#!/usr/bin/env bash
#
# Production deploy for the MAKY.STORE storefront.
#
# Canonical procedure: CLAUDE.md §13. This script IS that procedure — the order of the
# steps is what makes them safe, so run the script rather than the steps.
#
# Run on the production box, in /opt/storefront, as `ubuntu`. Never as root: a root build
# leaves .next root-owned and PM2 (running as ubuntu) can no longer write its ISR cache.
#
#   ./scripts/ops/deploy-production.sh --dry-run
#   ./scripts/ops/deploy-production.sh --rehearse
#   ./scripts/ops/deploy-production.sh -m "M.2 CMS block renderers"
#
# Three ways to switch, picked by --mode (default auto: bridge if nginx has been prepared by
# scripts/ops/nginx-upstream.sh, otherwise restart). All three build the new version in a scratch
# tree next to the live one, never under the running server.
#
#   bridge    the new build runs on a spare port and is fully gated while nobody sees it, and has to
#             show what the gate cannot see (the category list it read from Saleor, the catalogue
#             release it took from CFM); nginx is pointed at it, the live process is swapped onto the
#             same build, gated again, and nginx goes back. Customers see no error. This is the
#             default once nginx is prepared.
#   restart   stop the live process, install the finished build, start it: a gap of the few seconds
#             the server takes to boot. Needs nothing from nginx.
#   classic   the old flow: stop, build in place, start. 3 to 4 minutes of 502.
#
# --rehearse builds aside, runs the build on the spare port, gates it, and removes everything again.
# It switches nothing and touches neither the live process nor nginx.
#
# The bridge and the live process are both registered with PM2 from a clean environment (the live one with
# pm2 delete, then pm2 start npm ...), not started again from the record PM2 keeps: that record holds the
# environment of whichever shell registered the process, and carried an agent session's tokens through every
# deploy (CLAUDE.md §13.2.1). After each start the script says what the process was started with, names only.
#
# Exit codes
#   0   deployed and verified
#   1   failed before the commit point — the previous build was restored
#   70  internal state error — restored, and the script is at fault
#   71  CRITICAL: the deploy failed AND the restore failed; the site may be down (in bridge mode it
#       may instead be running on the bridge: the message says which)
#   75  deployed and verified, but a post-deploy step (external check, log, prune) failed
#
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/storefront}"
ROLLBACK_DIR="${ROLLBACK_DIR:-/opt/storefront-rollbacks}"
PM2_APP="${PM2_APP:-maky-storefront}"          # never maky-smtp-app: separate service, transactional mail
LOCAL_URL="${LOCAL_URL:-http://127.0.0.1:3000}"
PUBLIC_HOST="${PUBLIC_HOST:-maky.store}"
PUBLIC_URL="${PUBLIC_URL:-https://${PUBLIC_HOST}}"
NGINX_LOCAL_IP="${NGINX_LOCAL_IP:-127.0.0.1}"
SMOKE_PATH="${SMOKE_PATH:-/sk}"
ASSET_GATE_CATEGORY_PATH="${ASSET_GATE_CATEGORY_PATH:-${SMOKE_PATH%/}/stresne-nosice}"
ASSET_GATE_PDP_PATH="${ASSET_GATE_PDP_PATH:-}"
DEPLOY_LOG="${DEPLOY_LOG:-/opt/DEPLOYMENTS.log}"
LOCK_FILE="${LOCK_FILE:-/run/lock/maky-storefront-deploy.lock}"
KEEP_SNAPSHOTS="${KEEP_SNAPSHOTS:-2}"
MIN_FREE_MEM_MB="${MIN_FREE_MEM_MB:-10240}"
MIN_FREE_DISK_MB="${MIN_FREE_DISK_MB:-10240}"
# Between the two the deploy goes ahead and says so: the disk is the thing that took production down on this box
# once, and a deploy is the one moment somebody reads this output.
WARN_FREE_DISK_MB="${WARN_FREE_DISK_MB:-20480}"
READY_TIMEOUT_S="${READY_TIMEOUT_S:-120}"
RESTORE_TIMEOUT_S="${RESTORE_TIMEOUT_S:-60}"
MIN_ASSET_BYTES="${MIN_ASSET_BYTES:-1000}"
# A floor, not an assertion of the exact count: the catalogue grows. 481 URLs on
# 2026-08-06 with one live market. Raise it as markets go live.
MIN_SITEMAP_URLS="${MIN_SITEMAP_URLS:-400}"
EXTERNAL_RETRIES="${EXTERNAL_RETRIES:-3}"
EXTERNAL_RETRY_SLEEP_S="${EXTERNAL_RETRY_SLEEP_S:-5}"

# The build is made in a scratch tree beside $APP_DIR (same filesystem, so installing it is a rename).
BUILD_DIR="${BUILD_DIR:-/opt/storefront-build}"
BUILD_NICE="${BUILD_NICE:-10}"                  # the live process keeps the CPU while the build runs
BRIDGE_APP="${BRIDGE_APP:-maky-storefront-bridge}"
BRIDGE_PORT="${BRIDGE_PORT:-3100}"
BRIDGE_URL="${BRIDGE_URL:-http://127.0.0.1:${BRIDGE_PORT}}"
CANONICAL_ADDR="${CANONICAL_ADDR:-${LOCAL_URL#*://}}"
BRIDGE_ADDR="${BRIDGE_ADDR:-${BRIDGE_URL#*://}}"
PROBE_ADDR="${PROBE_ADDR:-127.0.0.1:3199}"      # nginx's loopback listener, same upstream as the public one
NGINX_TOOL="${NGINX_TOOL:-$(dirname "${BASH_SOURCE[0]}")/nginx-upstream.sh}"
SLIM_TOOL="${SLIM_TOOL:-$(dirname "${BASH_SOURCE[0]}")/slim-next-dir.mjs}"
DRAIN_TIMEOUT_S="${DRAIN_TIMEOUT_S:-20}"
PROBE_INTERVAL_S="${PROBE_INTERVAL_S:-0.5}"
PROBE_MAX_ITERATIONS="${PROBE_MAX_ITERATIONS:-2400}"   # a probe nobody stopped ends by itself
PROC_ROOT="${PROC_ROOT:-/proc}"                 # where processes are looked up (name, directory, environment names): only the tests change it

# What a new process has to show, besides passing the gate, before customers are sent to it. Two things the
# server does in the background of its first requests: it reads the category list from Saleor at boot, and
# when the release manifest is on it takes the catalogue files CFM published, from the cache of the last
# verified release and then from the network. A page that renders is not proof of either.
CATEGORIES_WAIT_S="${CATEGORIES_WAIT_S:-45}"
CATALOG_PARITY_WAIT_S="${CATALOG_PARITY_WAIT_S:-90}"
CATALOG_PARITY_POLL_S="${CATALOG_PARITY_POLL_S:-3}"

# The bridge shares Saleor with the live process, which is serving every customer while the bridge boots and is gated.
# Measured on the deploy of PR 160 + 161 (2026-11-27, 23:11 to 23:39 UTC): the box's CPU was not the limit (load at most
# 1.21 on 4 cores), Saleor was. Two processes with a queue of 6 slots each put up to 12 queries on it at once, and the
# bridge's own sitemap warm-up walked the catalogue of all twelve markets for 684 s while customers were still on the live
# process: 59 product-presence deadlines on the live site in that window, 25 of them starved in the queue, and 19 answers
# 503 to crawlers while the bridge warmed its categories. So the bridge does not walk the catalogue:
#
#   BRIDGE_SITEMAP_PREWARM         MAKY_SITEMAP_PREWARM for the bridge. 0 by default: no twelve catalogue walks on the
#                                  bridge. A crawler that asks the bridge for a product shard walks that one market on
#                                  demand, as a request on any process does. Empty: what .env says.
#   BRIDGE_SITEMAP_GATE            what the gate on the bridge reads of the sitemap. `index` by default: the index and
#                                  one shard (the product shard of the smoke market, which the representative PDP is
#                                  taken from anyway). Every shard and the floor MIN_SITEMAP_URLS are still read on the
#                                  live process before the commit point (LIVE_FULL_SITEMAP): a sitemap that is short or
#                                  broken there rolls back as before. `full`: every shard on the bridge too.
#   BRIDGE_SALEOR_MAX_CONCURRENT   its Saleor queue (SALEOR_MAX_CONCURRENT_REQUESTS). Empty by default: what .env says,
#                                  as the live process. 3 (PR 164) and 4 (the deploy of PR 165) starved the customers on
#                                  the bridge: 281 and 288 product-presence deadlines in the queue, and 213 answers 503
#                                  to crawlers with 4. A number gives the bridge that queue for one run.
#
# Where the customers are while the live process reads every shard (LIVE_FULL_SITEMAP):
#
#   after-handback   the default. On the live process after the swap the gate reads the index and one shard, as on the
#                    bridge, and customers go back to it as soon as that passed and it serves the bridge's catalogue
#                    release. Then every shard and the floor are read on it, with customers on it and the bridge
#                    standing by: still before the commit point, so a sitemap that fails there puts customers on the
#                    bridge again, restores the old build and brings them back to it. Reading every shard waits for the
#                    live process's own catalogue walk (902 s on the deploy of PR 164); with customers held on the
#                    bridge for it they were there 18 to 19.5 minutes (PR 164 and 165), where the swap and the page
#                    gate take a few.
#   behind-bridge    the order of PR 164: every shard is read on the live process while customers are still on the bridge.
#
# BRIDGE_* values are given to the bridge in the environment it is registered with (pm2_clean), where they win over .env,
# because Next does not overwrite a variable that is already set. The live process is registered without them and
# runs with what .env says.
BRIDGE_SALEOR_MAX_CONCURRENT="${BRIDGE_SALEOR_MAX_CONCURRENT-}"
BRIDGE_SITEMAP_PREWARM="${BRIDGE_SITEMAP_PREWARM-0}"
BRIDGE_SITEMAP_GATE="${BRIDGE_SITEMAP_GATE:-index}"
LIVE_FULL_SITEMAP="${LIVE_FULL_SITEMAP:-after-handback}"

# The optimised images the displaced server made (.next/cache/images) go into the new build, so the new process does
# not fetch and encode every image of every market again (carry_image_cache). An entry is named after the image's
# address, width, quality and format, not after the build, so it serves the new build as it served the old one.
#
#   CARRY_IMAGE_CACHE    1 by default. 0: the new process starts without them for one run, as every deploy did before,
#                        and they go with the snapshot. That is also how a deploy still clears an image that was
#                        replaced under the same address, which the cache otherwise keeps until its entry runs out.
#   IMAGE_CARRY_MAX      the most images a new process takes over; with more they stay with the snapshot, as with 0
#                        above. On 2027-01-01 the live cache held 408 301 (5.6 GB) and the new build had a smaller cap
#                        (512 MiB for 3 GiB): the process read them for four and a half minutes, then deleted most of
#                        them all at once on the threads its pages need, and the gate failed on a listing that did not
#                        answer. The box reads about 1 500 a second, so 100 000 is a good minute, and a cache at its cap
#                        of 512 MiB holds some 40 000 to 60 000 (an estimate from the sizes measured that day).
#   IMAGE_INDEX_WAIT_S   how long the deploy waits for the new process to answer one image. Next reads every file of
#                        the image cache it finds at the first /_next/image request of a process and answers no image
#                        before it has (image-optimizer.js, initCacheEntries). Measured with Next 16.5.3 on a made-up
#                        cache, a cloud machine, not the box: 863 MB in 24 529 files 5 s (files in memory) to 8 s (read
#                        from disk), 3 GB in 85 000 files 16 to 27 s. In bridge mode the wait is behind the bridge.
#   IMAGE_INDEX_PROBE    the image asked for: a small file of public/, so that nothing depends on another host.
CARRY_IMAGE_CACHE="${CARRY_IMAGE_CACHE:-1}"
IMAGE_CARRY_MAX="${IMAGE_CARRY_MAX:-100000}"
IMAGE_INDEX_WAIT_S="${IMAGE_INDEX_WAIT_S:-120}"
IMAGE_INDEX_PROBE="${IMAGE_INDEX_PROBE:-/_next/image?url=%2Ffavicon-32x32.png&w=64&q=75}"

# Every width the shop has ever offered its pictures in. A page left open over a deploy and Google Images go on asking
# for the old ones, so a new build answers each, itself or by one redirect (src/lib/retired-image-widths.ts): gate_images.
# A width that is added later joins the list; none is ever taken off it.
IMAGE_WIDTHS_EVER=(32 48 64 96 128 256 384 640 750 828 1080 1200 1920 2048 3840)
# And one it never had. Answered, it would mean that anybody can have any size of any picture made here.
IMAGE_WIDTH_NEVER=100

DRY_RUN=0
REHEARSE=0
MODE="${DEPLOY_MODE:-auto}"
NOTE=""

# --- state the failure handler needs -----------------------------------------------
SNAPSHOT=""            # absolute path of the moved-out .next; empty until it is moved
COMMITTED=0            # 1 once the local gate has passed — after this, never roll back
POST_DEPLOY_FAILED=0   # a post-commit step failed; the new build stays live
POST_DEPLOY_FAILED_STEPS=()   # and their labels — exit 75 must name the step, not point at the log
SUDO_KEEPALIVE_PID=""
TMP_FILES=()
TMP_PATH=""
DOWN_FROM=0
DOWNTIME=0
AVAIL_MEM_MB="?"
PREV_BUILD_ID="none"
PREV_SHA="unknown"
DEPLOY_SHA=""           # the commit this run builds, read once: another checkout on this box must not change it midway
DEPLOY_REF=""           # the branch it was on, or the commit itself when the checkout was on none
MARKET_LOG_FILE=""      # PM2 stdout log for $PM2_APP, resolved just before start
MARKET_LOG_OFFSET=0     # its size in bytes at that moment — this boot's log boundary
BUILD_LOG="${BUILD_LOG:-/tmp/maky-deploy-$(date -u +%Y%m%d-%H%M%S).log}"
CSS_PATH=""
declare -A CHECKED_BUILD_ASSETS=()
declare -A PAGE_IMAGE_WIDTHS=()   # the widths in which the pages under the gate ask for their pictures
IMAGE_CODE=""           # the last answer of image_in_width, and the same in words
IMAGE_DETAIL=""

# What the gate looks at. The canonical process and the bridge run the same gate, so it takes its
# target from here: classic and restart gate $LOCAL_URL / $APP_DIR, the bridge gates $BRIDGE_URL / $BUILD_DIR.
GATE_URL="$LOCAL_URL"
GATE_DIR="$APP_DIR"
# How much of the sitemap the gate reads: `full` (every shard, and the floor) everywhere but on the bridge, which reads
# what BRIDGE_SITEMAP_GATE says (gate_bridge).
SITEMAP_GATE="full"

# --- state for the build-aside flows -----------------------------------------------------
FLOW=""                 # classic | restart | bridge | rehearse — resolved after preflight
FLOW_REASON=""          # why auto picked it, for the dry run and the log
CANONICAL_STOPPED=0     # 1 between stopping $PM2_APP and seeing it answer again
SCRATCH=0               # 1 while $BUILD_DIR holds a tree this run made
BRIDGE_UP=0             # 1 while the bridge app is registered with PM2
BRIDGE_OUT_LOG=""       # where the bridge writes its stdout and stderr: files of this run (named after $BUILD_LOG),
BRIDGE_ERR_LOG=""       # so nothing older is in them, and kept after it so that a failure can be read
UPSTREAM_TOUCHED=0      # 1 once this run has asked nginx to switch, so it knows to look before it leaves
RELEASE_FAILED=0        # 1 once nginx would not take customers back: the exit handler does not ask a second time
HANDED_BACK=0           # 1 while customers are back on $PM2_APP before the commit point, the bridge standing by
BRIDGE_FROM=0           # when customers were sent to the bridge
BRIDGE_WINDOW_S=""      # how long they were on it, once they are back
NEW_NEXT=""             # the finished build waiting to be installed into $APP_DIR/.next
IMAGES_CARRIED=0        # 1 while the displaced build's optimised images are in the new build and its snapshot is without them
IMAGES_NOTE=""          # what became of them, for the deployment log
IMAGES_WAITING=0        # 1 when $PM2_APP had not answered an image by the end of IMAGE_INDEX_WAIT_S
PROBE_PID=""
PROBE_FILE=""
PROBE_SUMMARY=""

c_red=$'\033[31m'; c_yel=$'\033[33m'; c_grn=$'\033[32m'; c_dim=$'\033[2m'; c_off=$'\033[0m'
info() { printf '%s==>%s %s\n' "$c_grn" "$c_off" "$*"; }
step() { printf '\n%s=== %s ===%s\n' "$c_dim" "$*" "$c_off"; }
warn() { printf '%swarn:%s %s\n' "$c_yel" "$c_off" "$*" >&2; }
err()  { printf '%serror:%s %s\n' "$c_red" "$c_off" "$*" >&2; }
die()  { err "$*"; exit 1; }

usage() {
	sed -n '3,/^set -euo pipefail$/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//'
	cat <<-EOF

	Options:
	  -m, --note TEXT   what is going out and why (recorded in $DEPLOY_LOG)
	      --mode MODE   auto (default), bridge, restart or classic
	      --classic     same as --mode classic
	      --rehearse    build aside and gate it on the spare port; switch nothing
	      --dry-run     run preflight, print the plan, change nothing that is live or tracked
	                    (the preflight writes the generated GraphQL types its tests import)
	  -h, --help        this text

	There is deliberately no --allow-dirty: a deploy from an uncommitted tree would
	record a git_sha in MAKY_DEPLOY_META that does not describe what was built.
	EOF
}

parse_args() {
	while [[ $# -gt 0 ]]; do
		case "$1" in
			-m|--note) NOTE="${2:-}"; shift 2 ;;
			--mode)    MODE="${2:-}"; shift 2 ;;
			--classic) MODE="classic"; shift ;;
			--rehearse) REHEARSE=1; shift ;;
			--dry-run) DRY_RUN=1; shift ;;
			-h|--help) usage; exit 0 ;;
			*)         die "unknown argument: $1 (try --help)" ;;
		esac
	done
	case "$MODE" in
		auto|bridge|restart|classic) ;;
		*) die "unknown mode '$MODE' (auto, bridge, restart or classic)" ;;
	esac
}

# --- sudo ----------------------------------------------------------------------------
# The restore path needs sudo. If a password were required and the timestamp expired
# during a long build, the recovery would stop to ask for one with the site already down.
#
# Probe with `sudo -n true`, never with `sudo -v`. `-v` *validates credentials*, and that
# asks for a password even under NOPASSWD — the rule exempts running commands, not
# authenticating. On this box (`ubuntu`, NOPASSWD from cloud-init) `sudo -n true` succeeds
# while `sudo -n -v` answers "a password is required", so probing with `-v` killed
# preflight on a box where sudo was never actually a problem.
ensure_sudo() {
	if sudo -n true 2>/dev/null; then
		info "sudo is passwordless — no keepalive needed"
		return 0
	fi
	sudo -v || die "sudo is required (snapshot moves into $ROLLBACK_DIR, and $DEPLOY_LOG)"
	# A password is required here, so the ticket can expire mid-build. Each successful
	# `sudo -n true` extends it; `-v` would prompt again and is unusable non-interactively.
	local parent=$$
	(
		while kill -0 "$parent" 2>/dev/null; do
			sudo -n true 2>/dev/null || exit 1
			sleep 50
		done
	) &
	SUDO_KEEPALIVE_PID=$!
	info "sudo needs a password — keeping the ticket warm (pid $SUDO_KEEPALIVE_PID)"
}

stop_sudo_keepalive() {
	if [[ -n "$SUDO_KEEPALIVE_PID" ]]; then
		# Children first: killing the loop alone would orphan its `sleep`, which then
		# lingers for up to a minute after the deploy has finished.
		pkill -P "$SUDO_KEEPALIVE_PID" 2>/dev/null || true
		kill "$SUDO_KEEPALIVE_PID" 2>/dev/null || true
		SUDO_KEEPALIVE_PID=""
	fi
}

# --- failure handling ---------------------------------------------------------------
cleanup_tmp() {
	local f
	for f in ${TMP_FILES+"${TMP_FILES[@]}"}; do
		rm -f "$f"
	done
	TMP_FILES=()
}

# `next start` reads next.config.js (and what it imports, and public/) from the checkout, not from .next. So the old
# build put back under the checkout of the new commit is a mix of the two: on 2027-01-01 it asked for images in
# widths the new configuration no longer allowed, and the live site answered them 400 for six minutes. Before the old
# build is started again the checkout therefore goes to the commit that build was made from, as in the manual
# rollback (CLAUDE.md §13.3). `git checkout` refuses to overwrite somebody's uncommitted change, and nothing here
# forces it: then the old build starts anyway and the message says what to do.
checkout_live_commit() {
	local live head
	live=$(awk -F= '/^git_sha=/ {print $2}' "$APP_DIR/.next/MAKY_DEPLOY_META" 2>/dev/null) || live=""
	head=$(git -C "$APP_DIR" rev-parse HEAD 2>/dev/null) || head=""
	[[ -z "$live" || "$live" != "$head" ]] || return 0
	if [[ -n "$live" ]] && git -C "$APP_DIR" checkout -q --detach "$live" >/dev/null 2>&1; then
		info "the checkout is at ${live:0:7}, the commit of the build that is being started (it was at ${head:0:7}; go back with: git checkout ${DEPLOY_REF:-$head})"
		return 0
	fi
	err "the checkout stays at ${head:0:7} while the build being started is from ${live:0:7}${live:+ }(git would not check that commit out)"
	err "  it runs with the NEW next.config.js: check the images of $PUBLIC_URL$SMOKE_PATH now, and if they fail"
	err "  git -C $APP_DIR checkout <the commit of the live build>, then pm2 restart $PM2_APP (never --update-env)"
}

# A page that answers 200 says nothing about its pictures: that is how the six minutes above went unseen. So the restored
# process is asked for a picture in every width its own home page names, before customers go back to it. Only a refusal
# counts. No answer means that it still reads the image cache it was given back (index_image_cache), which passes by
# itself, and a wait for that is spent here, where the bridge holds customers.
check_restored_images() {
	local html width max="$IMAGE_INDEX_WAIT_S" asked=0
	new_tmp; html=$TMP_PATH
	if ! curl -fsS --max-time 25 "$LOCAL_URL$SMOKE_PATH" -o "$html"; then
		warn "could not read $SMOKE_PATH of the restored build — its images were not checked"
		return 0
	fi
	for width in $(image_widths_in "$html"); do
		asked=$(( asked + 1 ))
		if image_in_width "$LOCAL_URL" "$width" "$max"; then
			max=25
			continue
		fi
		if [[ "$IMAGE_CODE" == 000 ]]; then
			warn "the restored $PM2_APP did not answer an image within ${max}s — look at the images of $PUBLIC_URL$SMOKE_PATH"
			return 0
		fi
		err "THE RESTORED BUILD RUNS WITHOUT ITS IMAGES: its home page asks for them in width $width and it refuses that ($IMAGE_DETAIL)"
		err "  next start reads next.config.js from $APP_DIR; it has to be the one of the commit in .next/MAKY_DEPLOY_META:"
		err "  git -C $APP_DIR status, then git checkout <that commit>, then pm2 restart $PM2_APP (never --update-env)"
		return 1
	done
	(( asked == 0 )) || info "the restored build answers its images in all $asked widths its home page asks for"
	return 0
}

# Put the displaced build back. Used only before the commit point.
# `mv` (not `cp -a`): this snapshot is the artifact we just displaced, nothing else
# refers to it, and mv is instant and preserves ownership. Historical snapshots are
# restored with `cp -a` so they survive — see CLAUDE.md §13.3.
restore_canonical() {
	if [[ -z "$SNAPSHOT" ]]; then
		if (( CANONICAL_STOPPED == 1 )); then
			# Stopped, but nothing had been moved out yet: the old build is still in place.
			info "$PM2_APP was stopped before the snapshot — starting the untouched build again"
			checkout_live_commit
			start_canonical_again
			if wait_ready "$RESTORE_TIMEOUT_S"; then
				CANONICAL_STOPPED=0
				check_restored_images || return 1
				info "previous build is back up"
				return 0
			fi
			err "$PM2_APP DID NOT COME UP — intervene now"
			err "  pm2 logs $PM2_APP --nostream --lines 50"
			err "  if PM2 no longer lists it: $(register_hint)"
			return 1
		fi
		info "nothing was moved out — the live build is untouched"
		return 0
	fi
	if [[ ! -d "$SNAPSHOT" ]]; then
		err "snapshot $SNAPSHOT is gone — MANUAL RECOVERY REQUIRED"
		err "  ls $ROLLBACK_DIR   then follow CLAUDE.md §13.3"
		return 1
	fi

	# The start step may already have run. A live server keeps writing ISR shells into
	# .next/server/app, so `rm -rf` fails with "Directory not empty", the snapshot cannot
	# move back, and PM2 goes on serving a half-deleted build (exit 71, 2026-09-24).
	# Stop it first; stopping a stopped app is a no-op.
	pm2 stop "$PM2_APP" >/dev/null 2>&1 || true

	# The optimised images the new build took over from this snapshot go back into it first (carry_image_cache).
	return_image_cache

	if [[ -e "$APP_DIR/.next" ]]; then
		info "discarding the partial build (its log is at $BUILD_LOG)"
		rm -rf "${APP_DIR:?}/.next" || { err "could not remove the partial build"; return 1; }
	fi

	info "restoring $(basename "$SNAPSHOT")"
	sudo mv -T -- "$SNAPSHOT" "$APP_DIR/.next" || { err "could not move the snapshot back"; return 1; }
	SNAPSHOT=""
	# A pin marker must never ride back into the live tree and pin the next snapshot.
	rm -f "$APP_DIR/.next/.keep"

	checkout_live_commit
	start_canonical_again
	if wait_ready "$RESTORE_TIMEOUT_S"; then
		CANONICAL_STOPPED=0
		check_restored_images || return 1
		info "previous build is back up"
		return 0
	fi
	if (( BRIDGE_UP == 1 )); then
		err "$PM2_APP DID NOT COME UP — intervene now (customers are not affected while the bridge serves them)"
	else
		err "RESTORE DID NOT COME UP — the site is down, intervene now"
	fi
	err "  pm2 logs $PM2_APP --nostream --lines 50"
	err "  if PM2 no longer lists it: $(register_hint)"
	return 1
}

# Customers were already back on $PM2_APP when the gate failed (LIVE_FULL_SITEMAP=after-handback: every sitemap shard is
# read with them on it, before the commit point). Before the old build is put back under them they go onto the bridge
# again, which is still up and serves the new build, and the live port empties. If nginx will not take them there the
# restore goes ahead with them on $PM2_APP: they meet the seconds it takes to start, as in a restart, rather than a build
# that failed its gate staying live.
cover_with_bridge() {
	(( HANDED_BACK == 1 )) || return 0
	HANDED_BACK=0
	step "customers → bridge again, while the previous build is put back"
	if (( BRIDGE_UP == 1 )) && set_upstream bridge-primary; then
		BRIDGE_FROM=$(date +%s)
		drain_port "${CANONICAL_ADDR##*:}"
		info "customers are on the bridge again"
		return 0
	fi
	err "nginx would not put customers on the bridge: they meet the gap of the restore on $PM2_APP (the seconds it takes to start)"
	return 0
}

# The failure handler: customers off the live process (cover_with_bridge, when they were back on it), the live process
# back on its old build, then customers back on it, then the bridge and the scratch tree gone. In that order, so nothing
# is taken away from under a request.
restore() {
	local rc=0
	cover_with_bridge
	restore_canonical || rc=1
	if (( rc == 0 )); then
		release_bridge || rc=1
		return "$rc"
	fi

	# The live process could not be brought back. If a verified bridge is running, putting customers on
	# it is better than leaving them on a dead process — and its scratch tree must stay where it is.
	if [[ "$FLOW" == "bridge" ]] && (( BRIDGE_UP == 1 )); then
		if [[ "$(upstream_state)" == "bridge-primary" ]]; then
			err "customers are on the bridge ($BRIDGE_URL), which serves the new, verified build"
		elif set_upstream bridge-primary; then
			err "customers were sent to the bridge ($BRIDGE_URL), which serves the new, verified build"
		else
			err "the bridge could not be put in front either — the site may be down"
		fi
		err "$BUILD_DIR must stay until $PM2_APP is repaired: pm2 logs $PM2_APP (or register it again: $(register_hint)), then $NGINX_TOOL set canonical-only"
		[[ -z "$(bridge_env)" ]] || err "the bridge was started lighter on Saleor than $PM2_APP ($(bridge_env | paste -sd' ' -)): it carries customers through a repair, not as the site for good"
	elif (( BRIDGE_UP == 0 )); then
		remove_scratch || true
	fi
	return "$rc"
}

on_exit() {
	local code=$?
	trap - EXIT
	stop_sudo_keepalive

	# Past the commit point the new build is live and verified. A failure in logging,
	# pruning or an external check is a post-deploy problem — never a reason to throw
	# away a good deploy.
	if (( COMMITTED == 1 )); then
		if (( code != 0 )); then
			err "the new build is deployed and verified, but a post-deploy step failed (exit $code)"
			err "NOT rolling back."
		fi
		# A run cut short between the commit and the hand-back leaves customers on the bridge.
		(( RELEASE_FAILED == 1 )) || release_bridge || true
		probe_report
		cleanup_tmp
		exit "$code"
	fi

	if (( code == 0 )); then
		err "INTERNAL STATE ERROR: the script ended before the commit point without an error code"
		code=70
	fi

	err "deploy failed before the commit point (exit $code) — restoring the previous build"
	show_bridge_log
	if ! restore; then
		err "CRITICAL: the deploy failed AND the restore failed"
		err "build log: $BUILD_LOG"
		[[ -z "$BRIDGE_OUT_LOG" ]] || err "bridge log: $BRIDGE_OUT_LOG and $BRIDGE_ERR_LOG"
		probe_report
		cleanup_tmp
		exit 71
	fi
	probe_report
	cleanup_tmp
	err "build log: $BUILD_LOG"
	[[ -z "$BRIDGE_OUT_LOG" ]] || err "bridge log: $BRIDGE_OUT_LOG and $BRIDGE_ERR_LOG"
	exit "$code"
}

# --- helpers -------------------------------------------------------------------------
# The code a request got, 000 when curl did not finish it. Not `|| echo 000` after the call: curl has already
# printed the code it saw by the time it fails, so a body cut short after a 200 came back as "200000".
http_code() {
	local out
	out=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 25 "$@" 2>/dev/null) || out=000
	printf '%s' "$out"
}

# Sets TMP_PATH. Not for use inside $(...): the subshell would take the registration for cleanup_tmp with it.
new_tmp() {
	TMP_PATH=$(mktemp)
	TMP_FILES+=("$TMP_PATH")
}

# 200 with a body worth having. A 200 serving an empty file is still a broken site.
# Extra curl arguments (e.g. --resolve) may be appended.
#
# WANT_BYTES, when set, is the exact size the body must have and replaces the MIN_ASSET_BYTES floor.
# For a build chunk the size is known from disk, and a chunk can legitimately be tiny: the one that
# holds only the @font-face rules is 478 B, and a floor judged a good deploy a failed one (exit 75,
# twice). An exact size still fails an empty body and the HTML a wrong URL would answer.
fetch_ok() {
	local url="$1"; shift
	local out code size
	out=$(curl -sS -o /dev/null -w '%{http_code} %{size_download}' --max-time 25 "$@" "$url" 2>/dev/null) || out="000 0"
	code="${out%% *}"; size="${out##* }"
	if [[ "$code" == "200" ]] && [[ "$size" =~ ^[0-9]+$ ]]; then
		if [[ -n "${WANT_BYTES:-}" ]]; then
			if (( size == WANT_BYTES )); then
				info "ok  $url  (${size} B, matches build)"
				return 0
			fi
		elif (( size >= MIN_ASSET_BYTES )); then
			info "ok  $url  (${size} B)"
			return 0
		fi
	fi
	LAST_FETCH_DETAIL="HTTP $code, ${size} B${WANT_BYTES:+, build has ${WANT_BYTES} B}"
	return 1
}

require_local() {
	local url="$1"; shift
	fetch_ok "$url" "$@" || die "$url → ${LAST_FETCH_DETAIL:-unreachable}"
}
# Build chunks can legitimately be tiny. Require an exact nonzero byte match
# between this build's file and the body served by the new local process.
require_local_build_asset() {
	local asset="$1" disk_asset="$2"
	local out code served_size disk_size

	disk_size=$(stat -c '%s' -- "$disk_asset")
	(( disk_size > 0 )) || die "$asset is empty on disk ($disk_asset)"

	out=$(curl -sS -o /dev/null -w '%{http_code} %{size_download}' --max-time 25 "$GATE_URL$asset" 2>/dev/null) \
		|| out="000 0"
	code="${out%% *}"
	served_size="${out##* }"
	[[ "$served_size" =~ ^[0-9]+$ ]] || die "$asset returned an invalid byte count: $served_size"
	[[ "$code" == "200" ]] || die "$GATE_URL$asset → HTTP $code, ${served_size} B"
	(( served_size == disk_size )) \
		|| die "$asset size mismatch: served ${served_size} B, build has ${disk_size} B"

	info "ok  $GATE_URL$asset  (${served_size} B, matches build)"
}

# The widths in which an HTML document asks the optimizer for pictures, one a line. None is not an error.
image_widths_in() {
	{ grep -oE '/_next/image\?[^"'"'"'<>[:space:]]+' "$1" || true; } \
		| { grep -oE '[?&;]w=[0-9]+' || true; } | tr -dc '0-9\n' | sort -un
}

# Asks the process at $1 for one small picture of its own (IMAGE_INDEX_PROBE) in width $2, for at most $3 seconds.
# Returns 0 for a picture, at once or after one redirect. The redirect of a retired width may name the public
# address; its path is asked for here, on the process in question. Sets IMAGE_CODE and IMAGE_DETAIL.
image_in_width() {
	local base="$1" width="$2" max="${3:-25}" path out type next hop
	path=$(sed -E "s/([?&])w=[0-9]+/\\1w=$width/" <<<"$IMAGE_INDEX_PROBE")
	IMAGE_DETAIL=""
	for hop in 1 2; do
		out=$(curl -sS -o /dev/null -w '%{http_code}|%{content_type}|%{redirect_url}' --max-time "$max" \
			-H 'Accept: image/avif,image/webp,*/*' "$base$path" 2>/dev/null) || out="000||"
		IFS='|' read -r IMAGE_CODE type next <<<"$out"
		IMAGE_DETAIL+="${IMAGE_DETAIL:+, then }HTTP $IMAGE_CODE${type:+ $type}"
		[[ "$IMAGE_CODE" != 200 || "$type" != image/* ]] || return 0
		[[ "$hop" == 1 && "$IMAGE_CODE" == 30[78] && "$next" =~ ^https?://[^/]+(/_next/image\?.+)$ ]] || return 1
		path="${BASH_REMATCH[1]}"
	done
	return 1
}

# Post-commit checks retry: one network blip must not be reported as a broken deploy.
check_external() {
	local label="$1" url="$2"; shift 2
	local attempt
	for ((attempt = 1; attempt <= EXTERNAL_RETRIES; attempt++)); do
		if fetch_ok "$url" "$@"; then
			return 0
		fi
		if (( attempt < EXTERNAL_RETRIES )); then
			warn "$label: ${LAST_FETCH_DETAIL:-unreachable} (attempt ${attempt}/${EXTERNAL_RETRIES})"
			sleep "$EXTERNAL_RETRY_SLEEP_S"
		fi
	done
	warn "$label FAILED after ${EXTERNAL_RETRIES} attempts: $url → ${LAST_FETCH_DETAIL:-unreachable}"
	return 1
}

# Asks once and says what came back in PROBE_NOTE. Returns 0 only for a clean 200: the code AND a finished
# transfer, because a response that is cut off after its headers still reports 200 (curl prints the code it saw
# before it fails). The note is for the message that explains why a process was not ready: the first rehearsal on
# the box gave up after 120 probes with "did not answer", and a log with nothing in it to say what it had answered.
PROBE_NOTE=""
probe_once() {
	local url="$1" out rc=0 code size redirect msg
	out=$(curl -sS -o /dev/null --max-time 25 \
		-w '%{http_code}|%{size_download}|%{redirect_url}|%{errormsg}' "$url" 2>/dev/null) || rc=$?
	IFS='|' read -r code size redirect msg <<<"$out"
	code=${code:-000}
	if (( rc == 0 )) && [[ "$code" == "200" ]]; then
		PROBE_NOTE="HTTP 200, ${size} B"
		return 0
	fi
	if [[ "$code" == "000" ]]; then
		PROBE_NOTE="no HTTP answer (curl exit ${rc}${msg:+: $msg})"
	elif (( rc != 0 )); then
		PROBE_NOTE="HTTP ${code}, then the transfer failed after ${size:-0} B (curl exit ${rc}${msg:+: $msg})"
	elif [[ "$redirect" == "$url" ]]; then
		PROBE_NOTE="HTTP ${code}, redirecting to the very address it was asked for (${redirect})"
	elif [[ -n "$redirect" ]]; then
		PROBE_NOTE="HTTP ${code}, redirecting to ${redirect}"
	else
		PROBE_NOTE="HTTP ${code}, ${size:-0} B"
	fi
	return 1
}

# What the first and the last probe of the last wait got, for the message that gives up.
READY_FIRST=""
READY_LAST=""

wait_ready_at() {
	local base="$1" budget="${2:-$READY_TIMEOUT_S}" i
	READY_FIRST=""
	READY_LAST=""
	for ((i = 0; i < budget; i++)); do
		if probe_once "$base$SMOKE_PATH"; then
			return 0
		fi
		READY_FIRST="${READY_FIRST:-$PROBE_NOTE}"
		READY_LAST="$PROBE_NOTE"
		sleep 1
	done
	return 1
}

# " — what it answered", appended to the message of a process that did not become ready.
ready_detail() {
	[[ -n "$READY_LAST" ]] || return 0
	if [[ "$READY_FIRST" == "$READY_LAST" ]]; then
		printf ' — every probe got: %s' "$READY_LAST"
	else
		printf ' — the first probe got: %s; the last: %s' "$READY_FIRST" "$READY_LAST"
	fi
}

wait_ready() { wait_ready_at "$LOCAL_URL" "${1:-$READY_TIMEOUT_S}"; }

soft() {
	local label="$1"; shift
	if "$@"; then
		return 0
	fi
	POST_DEPLOY_FAILED=1
	POST_DEPLOY_FAILED_STEPS+=("$label")
	warn "post-deploy step failed: ${label} — the new build stays live"
	return 0
}

# --- steps ---------------------------------------------------------------------------
take_lock() {
	# Claude, Codex and a human all work on this box. Two concurrent deploys would stop
	# PM2 twice, displace each other's .next and roll each other back.
	local dir
	dir=$(dirname "$LOCK_FILE")
	[[ -d "$dir" ]] || LOCK_FILE="${TMPDIR:-/tmp}/$(basename "$LOCK_FILE")"
	exec 9>"$LOCK_FILE" || die "cannot open lock file $LOCK_FILE"
	flock -n 9 || die "another storefront deploy is already running (lock: $LOCK_FILE)"
}

assert_not_root() {
	[[ "${EUID:-$(id -u)}" -ne 0 ]] || die "run as ubuntu, not root — a root build makes .next unwritable for PM2"
}

# The tests of the preflight import the generated GraphQL types (src/gql, src/checkout/graphql/generated). They are
# gitignored build output, so what the checkout holds is what the last deploy left there: the types of the commit
# that is live. A commit that adds or changes a .graphql document was therefore tested against types that do not
# have it, and vitest does not say so: the document is undefined, and the test that uses it fails on something else
# (25 tests of page.metadata.test.ts with "Cannot read properties of undefined (reading 'toString')" before the
# deploy of PR 192 on 2026-12-19, the same with PR 170 on 2026-12-01, both times got around by hand). So the types
# of this commit are generated first, the way `prebuild` generates them for the build a few minutes later: both
# codegens, against the Saleor that .env names. A document Saleor refuses stops the deploy here, before anything
# was built. Nothing running reads these files (the server serves .next), which is why a dry run and a rehearsal
# write them too: their tests need them just as much.
generate_types_for_tests() {
	local log="${BUILD_LOG}.types"
	if ! pnpm run generate:all >"$log" 2>&1; then
		tail -n 12 "$log" 2>/dev/null | sed 's/^/    /' >&2 || true
		die "the GraphQL types of this commit could not be generated — see $log. The tests import them and the build generates them the same way, so neither would get further"
	fi
	info "GraphQL types of this commit generated (src/gql, src/checkout/graphql/generated)"
}

preflight() {
	step "preflight"

	assert_not_root
	[[ "$APP_DIR" == /* ]] || die "APP_DIR must be an absolute path, got '$APP_DIR'"
	[[ -d "$APP_DIR/.git" ]] || die "$APP_DIR is not a git checkout"
	cd "$APP_DIR"

	[[ -z "${NEXT_OUTPUT:-}" ]] || die "NEXT_OUTPUT='$NEXT_OUTPUT' is set — production runs in normal mode (CLAUDE.md §13.6); unset it"
	check_image_settings

	# Every tool any check below depends on. A check whose tool is missing must
	# stop the deploy here, not evaporate silently later and let the summary line
	# claim it passed — which is exactly what `command -v xmllint && …` did to the
	# sitemap validity check for as long as it existed.
	local cmd
	for cmd in pnpm pm2 curl git flock awk find sed stat python3 node du; do
		command -v "$cmd" >/dev/null || die "$cmd not found in PATH — a deploy check depends on it"
	done
	pm2 describe "$PM2_APP" >/dev/null 2>&1 || die "PM2 knows no app called '$PM2_APP'"

	# This script never installs dependencies. A tree whose pnpm-lock.yaml differs from
	# the lockfile node_modules was installed from builds on the old packages without a
	# word (Next 16.2.9 under a package.json that said 16.3.6, 2026-09-24), and installing
	# here would replace files the running server still loads. pnpm keeps a copy of the
	# lockfile it installed from in node_modules/.pnpm/lock.yaml.
	[[ -f node_modules/.pnpm/lock.yaml ]] \
		|| die "node_modules/.pnpm/lock.yaml is missing — cannot tell which dependencies are installed"
	cmp -s pnpm-lock.yaml node_modules/.pnpm/lock.yaml \
		|| die "pnpm-lock.yaml differs from what node_modules was installed from — a dependency change needs its own procedure (PM2 stopped, node_modules set aside, pnpm install --frozen-lockfile), not this script"

	generate_types_for_tests

	# Cheap and worth it: about two seconds, and it is what catches a drift between
	# public/ and src/lib/routing.generated.ts. That list decides which paths
	# the proxy passes through, so a stale one 404s the logo sitewide.
	if [[ "${SKIP_TESTS:-0}" != "1" ]]; then
		pnpm vitest run >"${BUILD_LOG}.tests" 2>&1 \
			|| die "the test suite fails — see ${BUILD_LOG}.tests (SKIP_TESTS=1 overrides, but not the routing tests)"
		info "test suite green"
	else
		# SKIP_TESTS does NOT cover these four. They are the only checks that decide
		# an HTTP status: routing-generated pins the asset list the proxy passes
		# through, route-policy pins that no market root segment can be swallowed by
		# the existence gate, and the two proxy suites pin the statuses themselves.
		# Skipping them to save two minutes is how a live legal page becomes a 404.
		warn "SKIP_TESTS=1 — only the routing tests will run"
		pnpm vitest run src/lib/routing-generated.test.ts src/lib/route-policy.test.ts \
			src/proxy.test.ts src/proxy.gate.test.ts src/lib/route-existence.test.ts \
			>"${BUILD_LOG}.tests" 2>&1 \
			|| die "the routing tests fail — SKIP_TESTS does not cover these; see ${BUILD_LOG}.tests"
		info "routing tests green"
	fi

	ensure_sudo
	[[ -d "$ROLLBACK_DIR" ]] || { info "creating $ROLLBACK_DIR"; sudo mkdir -p "$ROLLBACK_DIR"; }

	local avail_disk
	AVAIL_MEM_MB=$(free -m | awk '/^Mem:/ {print $7}')
	avail_disk=$(df -Pm "$APP_DIR" | awk 'NR==2 {print $4}')
	info "memory available: ${AVAIL_MEM_MB} MB   disk free: ${avail_disk} MB"
	(( AVAIL_MEM_MB >= MIN_FREE_MEM_MB )) || die "only ${AVAIL_MEM_MB} MB of memory available, need ${MIN_FREE_MEM_MB} (stop the agents, or override MIN_FREE_MEM_MB for this run)"
	(( avail_disk >= MIN_FREE_DISK_MB )) || die "only ${avail_disk} MB of disk free, need ${MIN_FREE_DISK_MB}"
	if (( avail_disk < WARN_FREE_DISK_MB )); then
		warn "only ${avail_disk} MB of disk free (the deploy warns below ${WARN_FREE_DISK_MB}): see where it went with 'du -sh $ROLLBACK_DIR/.next.rollback-* $APP_DIR/.next'; CLAUDE.md §13.3.1"
	fi
	[[ -f "$SLIM_TOOL" ]] || die "$SLIM_TOOL is missing — the snapshot of this deploy could not be slimmed"

	if [[ -n "$(git status --porcelain)" ]]; then
		git status --short | head -20 >&2
		die "working tree is dirty — commit first; a deploy from an uncommitted tree records a git_sha that does not describe what was built"
	fi

	# What is deployed right now, read from the artifact rather than from git HEAD:
	# HEAD is the commit about to be built, the live .next came from an earlier one.
	if [[ -f "$APP_DIR/.next/BUILD_ID" ]]; then
		PREV_BUILD_ID=$(cat "$APP_DIR/.next/BUILD_ID")
	elif [[ "${ALLOW_NO_BASELINE:-0}" == "1" ]]; then
		warn "no current .next/BUILD_ID — deploying without a rollback point (ALLOW_NO_BASELINE=1)"
	else
		die "no .next/BUILD_ID in $APP_DIR — there is nothing to snapshot, so this deploy would have no rollback.
Restore a snapshot first (CLAUDE.md §13.3), or set ALLOW_NO_BASELINE=1 for a one-off bootstrap."
	fi
	if [[ -f "$APP_DIR/.next/MAKY_DEPLOY_META" ]]; then
		PREV_SHA=$(awk -F= '/^git_sha=/ {print substr($2, 1, 7)}' "$APP_DIR/.next/MAKY_DEPLOY_META")
		[[ -n "$PREV_SHA" ]] || PREV_SHA="unknown"
	else
		warn "the live build has no MAKY_DEPLOY_META — its commit is unknown, the snapshot will say so"
	fi

	DEPLOY_SHA=$(git rev-parse HEAD)
	DEPLOY_REF=$(git symbolic-ref -q --short HEAD) || DEPLOY_REF="$DEPLOY_SHA"
	info "deploying ${DEPLOY_SHA:0:7} ($(git rev-parse --abbrev-ref HEAD)) — $(git log -1 --format=%s "$DEPLOY_SHA")"
	info "currently serving BUILD_ID $PREV_BUILD_ID from $PREV_SHA"
	# The checkout is ahead of the live build from the moment it is moved to the new commit until the swap, and
	# `next start` reads its configuration from the checkout (see checkout_live_commit).
	if git rev-parse -q --verify "$PREV_SHA^{commit}" >/dev/null 2>&1 \
		&& ! git diff --quiet "$PREV_SHA" "$DEPLOY_SHA" -- next.config.js src/config cache-handler.mjs use-cache-handler.mjs; then
		warn "the configuration differs from the live build's: until this commit is deployed, a restart of $PM2_APP would start the old build with the new one (git checkout $PREV_SHA first)"
	fi
	# Printed here so a --dry-run shows it too. Confirmed against the running
	# process after the gate, by check_market_state.
	info "indexable markets requested by .env: $(market_state_from_env)"
	warn_shell_shadows_dotenv
	ps -eo pid,comm,rss --sort=-rss | head -5
}

# Copy the keys other systems issue for the storefront from AWS SSM into .env (CLAUDE.md
# §13.9) — before the stop, so it adds no downtime, and before the build, so a build-time
# variable would be current too. The process registered below reads the new .env when it starts.
#
# Warn-only, on purpose: an SSM or IAM hiccup leaves .env exactly as the last successful sync
# wrote it, which is the state the live site already runs on, so it is never a reason to hold
# a deploy back. A dry run only reports what would change.
sync_secrets() {
	step "secrets"
	local sync="$APP_DIR/scripts/ops/sync-secrets.sh" out rc=0
	if [[ ! -x "$sync" ]]; then
		warn "no $sync in this tree — .env left as it is"
		return 0
	fi
	if (( DRY_RUN == 1 || REHEARSE == 1 )); then
		out=$(ENV_FILE="$APP_DIR/.env" "$sync" --check 2>&1) || rc=$?
	else
		out=$(ENV_FILE="$APP_DIR/.env" "$sync" 2>&1) || rc=$?
	fi
	case "$rc" in
		0) info "$out" ;;
		10) info "$out (the start step below loads it)" ;;
		*) warn "could not sync secrets from SSM (exit $rc) — .env left as it was: $out" ;;
	esac
	return 0
}

snapshot_name() {
	printf '%s/.next.rollback-%s-%s-%s' "$ROLLBACK_DIR" "$PREV_SHA" "$PREV_BUILD_ID" "$(date -u +%Y%m%dT%H%M%SZ)"
}

snapshot() {
	step "stop + snapshot"
	DOWN_FROM=$(date +%s)
	# Set first: a stop that fails halfway still has to be followed by a start.
	CANONICAL_STOPPED=1
	pm2 stop "$PM2_APP" >/dev/null
	info "$PM2_APP stopped — downtime starts now"

	[[ -e "$APP_DIR/.next" ]] || { warn "no .next to snapshot"; return 0; }

	local name
	name=$(snapshot_name)
	[[ ! -e "$name" ]] || die "snapshot already exists: $name"
	# -T so an existing target is never treated as a directory to nest .next inside.
	sudo mv -T -- "$APP_DIR/.next" "$name"
	SNAPSHOT="$name"
	info "snapshot: $(basename "$SNAPSHOT")"
}

build() {
	step "build"
	info "log: $BUILD_LOG"
	# Snapshotting by mv left no .next, so the build starts with a cold fetch cache —
	# deliberate, see CLAUDE.md §13.2.
	if ! pnpm build 2>&1 | tee "$BUILD_LOG"; then
		die "pnpm build failed — see $BUILD_LOG"
	fi
	[[ -f "$APP_DIR/.next/BUILD_ID" ]] || die "build finished but there is no .next/BUILD_ID"
	info "new BUILD_ID $(cat "$APP_DIR/.next/BUILD_ID")"
}

write_meta_in() {
	local dir="$1" sha="${2:-$DEPLOY_SHA}"
	step "metadata"
	# BUILD_ID alone does not say which commit produced it, and git HEAD may have moved
	# on since. This travels with the artifact into the rollback directory, so the next
	# deploy can name its snapshot correctly and a rollback knows which sha to check out.
	{
		echo "git_sha=$sha"
		echo "git_ref=$(git -C "$APP_DIR" rev-parse --abbrev-ref HEAD)"
		echo "git_subject=$(git -C "$APP_DIR" log -1 --format=%s "$sha")"
		echo "build_id=$(cat "$dir/.next/BUILD_ID")"
		echo "built_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
		echo "built_by=$(id -un)@$(hostname)"
		echo "node=$(node -v 2>/dev/null || echo unknown)"
	} > "$dir/.next/MAKY_DEPLOY_META"
	cat "$dir/.next/MAKY_DEPLOY_META"
}

# Classic builds the working tree itself, so what it records is the commit that tree is on now.
write_meta() { write_meta_in "$APP_DIR" "$(git -C "$APP_DIR" rev-parse HEAD)"; }

# --- the environment a process is registered with -------------------------------------------------
# PM2 keeps, with a process, the environment of the shell that registered it, and `pm2 stop`, `pm2 start <name>` and
# `pm2 restart <name>` start it again from that record unchanged. `pm2 restart <name> --update-env` adds the whole
# environment of the calling shell to it and never takes a name out. The live process was registered, and later
# restarted that way, from agent sessions, so its record carried their variables, tokens included, through every
# deploy; and a value stored with a process wins over .env, because Next does not overwrite a variable that is already
# set (CLAUDE.md §13.2.1; found by the first bridge deploy, 2026-10-06).
#
# So both processes are registered the same way, from nothing but what starting the app takes. Everything the app is
# configured with is in .env, which Next reads itself when the process starts.
#
# Leading NAME=value arguments are added to that environment, and only those: the bridge's lighter settings
# (bridge_env), never anything of the calling shell's.
pm2_clean() {
	local -a extra=()
	while (( $# > 0 )) && [[ "$1" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]]; do
		extra+=("$1")
		shift
	done
	env -i HOME="$HOME" PATH="$PATH" LANG=C.UTF-8 ${PM2_HOME:+PM2_HOME="$PM2_HOME"} ${extra[@]+"${extra[@]}"} pm2 "$@"
}

# The NAME=value pairs the bridge is registered with on top of the clean environment, one a line: see
# BRIDGE_SALEOR_MAX_CONCURRENT and BRIDGE_SITEMAP_PREWARM. Settings, not secrets, so they may be printed.
bridge_env() {
	[[ -z "$BRIDGE_SALEOR_MAX_CONCURRENT" ]] || printf 'SALEOR_MAX_CONCURRENT_REQUESTS=%s\n' "$BRIDGE_SALEOR_MAX_CONCURRENT"
	[[ -z "$BRIDGE_SITEMAP_PREWARM" ]] || printf 'MAKY_SITEMAP_PREWARM=%s\n' "$BRIDGE_SITEMAP_PREWARM"
}

# Refuses settings for the bridge that would not do what they say, before anything is started.
check_bridge_settings() {
	if [[ -n "$BRIDGE_SALEOR_MAX_CONCURRENT" && ! "$BRIDGE_SALEOR_MAX_CONCURRENT" =~ ^[1-9][0-9]*$ ]]; then
		die "BRIDGE_SALEOR_MAX_CONCURRENT must be a whole number of 1 or more, or empty for what .env says; got '$BRIDGE_SALEOR_MAX_CONCURRENT'"
	fi
	case "$BRIDGE_SITEMAP_PREWARM" in
		""|0|1) ;;
		*) die "BRIDGE_SITEMAP_PREWARM must be 0, 1 or empty for what .env says; got '$BRIDGE_SITEMAP_PREWARM'" ;;
	esac
	case "$BRIDGE_SITEMAP_GATE" in
		index|full) ;;
		*) die "BRIDGE_SITEMAP_GATE must be index or full; got '$BRIDGE_SITEMAP_GATE'" ;;
	esac
	case "$LIVE_FULL_SITEMAP" in
		after-handback|behind-bridge) ;;
		*) die "LIVE_FULL_SITEMAP must be after-handback or behind-bridge; got '$LIVE_FULL_SITEMAP'" ;;
	esac
}

# Registers $PM2_APP afresh: `npm start -- -p <port>` in $APP_DIR, started on the spot. $1 and $2 are the stdout and
# stderr logs of the record this replaces, so the log the market read-back takes its boot boundary from stays the same file.
register_canonical() {
	local out_log="${1:-}" err_log="${2:-}"
	pm2_clean start npm --name "$PM2_APP" --cwd "$APP_DIR" \
		${out_log:+--output "$out_log"} ${err_log:+--error "$err_log"} \
		-- start -- -p "${CANONICAL_ADDR##*:}" >/dev/null
}

# What to type, from a shell, to register $PM2_APP again by hand: for a message, when PM2 has lost the record.
register_hint() {
	printf 'pm2 delete %s; env -i HOME="$HOME" PATH="$PATH" pm2 start npm --name %s --cwd %s -- start -- -p %s' \
		"$PM2_APP" "$PM2_APP" "$APP_DIR" "${CANONICAL_ADDR##*:}"
}

# Starts $PM2_APP on the build in $APP_DIR: the record PM2 holds for it goes, and the process is registered again from
# a clean environment. Returns 1, with the reason on stderr, when it cannot.
start_canonical() {
	local out_log err_log rc=0
	out_log=$(pm2_field "$PM2_APP" pm_out_log_path)
	err_log=$(pm2_field "$PM2_APP" pm_err_log_path)
	pm2_has_app "$PM2_APP" || rc=$?
	case "$rc" in
		0) pm2 delete "$PM2_APP" >/dev/null 2>&1 || { err "pm2 could not delete the old record of $PM2_APP"; return 1; } ;;
		1) ;;
		*) err "cannot read PM2's process list (pm2 jlist) — not registering $PM2_APP blind"; return 1 ;;
	esac
	register_canonical "$out_log" "$err_log" || { err "pm2 could not register $PM2_APP"; return 1; }
}

# The restore's way to start it. Where PM2 will not take a clean registration it falls back to the record it holds:
# a live process whose environment is not clean is better than none.
start_canonical_again() {
	start_canonical && return 0
	pm2 start "$PM2_APP" >/dev/null 2>&1 || pm2 restart "$PM2_APP" >/dev/null 2>&1 || true
}

# The pid of the `next-server` whose working directory is $1. Found by directory and not by name: maky-smtp-app, on the same
# box, runs a next-server of its own (Next 15), so `ps | awk '/next-server/'` finds two. Next titles its server process
# `next-server (v16.x)`, which is what /proc/<pid>/comm starts with.
server_pid_in() {
	local dir p comm cwd
	dir=$(readlink -f -- "$1" 2>/dev/null) || return 1
	for p in "$PROC_ROOT"/[0-9]*; do
		comm=""
		{ read -r comm <"$p/comm"; } 2>/dev/null || continue
		[[ "$comm" == "next-server"* ]] || continue
		cwd=$(readlink -- "$p/cwd" 2>/dev/null) || continue
		if [[ "$cwd" == "$dir" ]]; then
			printf '%s\n' "${p##*/}"
			return 0
		fi
	done
	return 1
}

# The NAMES of the variables a process was started with, one a line, from /proc/<pid>/environ. Never a value, and not
# by cutting lines at "=": a value can hold newlines (a key), so the records are split at the NUL that ends each of them.
process_env_names() {
	local rec name
	[[ -r "$PROC_ROOT/$1/environ" ]] || return 1
	while IFS= read -r -d '' rec || [[ -n "$rec" ]]; do
		name="${rec%%=*}"
		if [[ "$rec" == *=* && "$name" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
			printf '%s\n' "$name"
		fi
	done <"$PROC_ROOT/$1/environ" | sort -u
}

# The NAMES .env defines, never a value.
dotenv_names() {
	local line
	[[ -f "$APP_DIR/.env" ]] || return 0
	while IFS= read -r line || [[ -n "$line" ]]; do
		line="${line#"${line%%[![:space:]]*}"}"
		line="${line#export }"
		if [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)= ]]; then
			printf '%s\n' "${BASH_REMATCH[1]}"
		fi
	done <"$APP_DIR/.env"
}

# What does not belong in the environment of a server process: the variables of an agent session, and whatever else looks like
# a credential. A name list for a warning, never a filter of what a process gets.
CREDENTIAL_NAMES_RE='^(CLAUDE|ANTHROPIC|OPENAI|AWS|GH|GITHUB|SSH|GPG)(_|$)|TOKEN|SECRET|PASSW|API_?KEY|PRIVATE|CREDENTIAL|AUTH'

# What the environment a running server process was started with is made of, as /proc shows it: how many names, which of them look
# like credentials and are not .env's, which of them are .env's and so hide its value (the value the process was started
# with wins). Names only, never a value. $1 says who, $2 is the directory it runs in. Warns, never fails: the process
# has passed its gate, and what it was started with is a finding for whoever reads this, not a reason to throw a build away.
#
# $3, when given, is the NAME=value pairs this deploy set on purpose (bridge_env), one a line. They are not counted as
# hiding .env, since winning over it is what they are for; they are said on a line of their own, with their values
# (settings, never secrets), and one that did not reach the process is a warning.
report_environment() {
	local who="$1" dir="$2" deliberate="${3:-}" pid name names total=0 pair
	local -a shadow=() foreign=() meant=() missing=()
	local -A in_dotenv=() on_purpose=() present=()
	if ! pid=$(server_pid_in "$dir"); then
		info "environment of $who: no next-server found in $dir"
		return 0
	fi
	if ! names=$(process_env_names "$pid"); then
		info "environment of $who (pid $pid): cannot be read"
		return 0
	fi
	while IFS= read -r name; do
		[[ -z "$name" ]] || in_dotenv["$name"]=1
	done < <(dotenv_names)
	while IFS= read -r pair; do
		[[ -z "$pair" ]] || on_purpose["${pair%%=*}"]=1
	done <<<"$deliberate"
	while IFS= read -r name; do
		[[ -n "$name" ]] || continue
		total=$((total + 1))
		present["$name"]=1
		if [[ -n "${on_purpose[$name]:-}" ]]; then
			continue
		elif [[ -n "${in_dotenv[$name]:-}" ]]; then
			shadow+=("$name")
		elif grep -qiE "$CREDENTIAL_NAMES_RE" <<<"$name"; then
			foreign+=("$name")
		fi
	done <<<"$names"
	while IFS= read -r pair; do
		[[ -n "$pair" ]] || continue
		if [[ -n "${present[${pair%%=*}]:-}" ]]; then meant+=("$pair"); else missing+=("${pair%%=*}"); fi
	done <<<"$deliberate"
	if (( ${#foreign[@]} == 0 && ${#shadow[@]} == 0 )); then
		info "environment of $who (pid $pid): $total names, none looks like a credential, none hides a value of .env"
	else
		info "environment of $who (pid $pid): $total names"
	fi
	if (( ${#meant[@]} > 0 )); then
		info "$who is given, on purpose and over .env: ${meant[*]}"
	fi
	if (( ${#missing[@]} > 0 )); then
		warn "environment of $who: ${missing[*]} did not reach the process, which runs with what .env says instead"
	fi
	if (( ${#foreign[@]} > 0 )); then
		warn "environment of $who: ${#foreign[@]} names look like credentials and are not .env's: ${foreign[*]} (names only; PM2 copies the environment of the shell that registers a process, CLAUDE.md §13.2.1)"
	fi
	if (( ${#shadow[@]} > 0 )); then
		warn "environment of $who: ${#shadow[@]} names are defined in .env too, and the value the process was started with wins: ${shadow[*]}"
	fi
	return 0
}

# The names the shell this deploy runs in exports and .env defines too. Next does not overwrite a variable that is
# already set, so the build, and the process the build is started by, would take the shell's value. Names only.
warn_shell_shadows_dotenv() {
	local name
	local -a names=()
	while IFS= read -r name; do
		[[ -z "$name" ]] || names+=("$name")
	done < <(comm -12 <(compgen -e | sort -u) <(dotenv_names | sort -u))
	if (( ${#names[@]} > 0 )); then
		warn "this shell exports ${#names[@]} names that $APP_DIR/.env defines too, and the shell's value wins over .env in the build: ${names[*]}"
	fi
}

# Where PM2 sends this app's stdout. Asked of PM2 rather than guessed from
# ~/.pm2/logs, because a renamed or relocated log would silently turn the market
# read-back into a check of the wrong file.
pm2_out_log() { pm2_field "$PM2_APP" pm_out_log_path; }

# One field of what PM2 holds for an app (its stdout log, its stderr log), empty when there is no such app or its
# list cannot be read. Never the environment: that is where the tokens are.
pm2_field() {
	pm2 jlist 2>/dev/null | python3 -c '
import json, sys
try:
    apps = json.load(sys.stdin)
except Exception:
    sys.exit(0)
for a in apps:
    if a.get("name") == sys.argv[1]:
        print(a.get("pm2_env", {}).get(sys.argv[2], "") or "")
        break
' "$1" "$2"
}

start() {
	step "start"
	# Boot boundary for check_market_state. PM2 never truncates this log, so the
	# read-back has to look at what THIS boot wrote and nothing else.
	#
	# Counting [market-state] lines in a sliding `pm2 logs --lines 1000` window
	# cannot do that. The window scrolls past the previous boot's line at about the
	# rate the asset gate fills it with [cms] lines, so the count comes out flat and
	# the check reports "no NEW line" on a perfectly healthy deploy. That is exactly
	# what exit 75 was on 2026-09-22 (fe04b47): the previous line sat 80 lines inside
	# a 1000-line window, and the gate wrote more than 80 lines before the check ran.
	# A byte offset has no such race.
	MARKET_LOG_FILE=$(pm2_out_log)
	if [[ -n "$MARKET_LOG_FILE" && -f "$MARKET_LOG_FILE" ]]; then
		MARKET_LOG_OFFSET=$(stat -c %s "$MARKET_LOG_FILE")
	else
		MARKET_LOG_FILE=""
		warn "cannot resolve the PM2 stdout log for $PM2_APP — the market read-back cannot run"
	fi
	# Registered afresh, from a clean environment, like the bridge: see pm2_clean.
	start_canonical || die "pm2 could not start $PM2_APP — if it no longer lists it: $(register_hint)"
	wait_ready || die "$PM2_APP did not answer on $LOCAL_URL$SMOKE_PATH within ${READY_TIMEOUT_S}s$(ready_detail)"
	CANONICAL_STOPPED=0
	info "responding on $LOCAL_URL$SMOKE_PATH"
	report_environment "$PM2_APP" "$APP_DIR"
}

# Pick a real PDP from the just-built sitemap so the asset gate follows the
# catalogue instead of pinning a product slug that can later be unpublished.
discover_representative_pdp() {
	if [[ -n "$ASSET_GATE_PDP_PATH" ]]; then
		printf '%s' "$ASSET_GATE_PDP_PATH"
		return 0
	fi

	local market="${SMOKE_PATH#/}"
	market="${market%%/*}"
	if [[ -z "$market" ]]; then
		err "cannot derive a market from SMOKE_PATH='$SMOKE_PATH'"
		return 1
	fi

	python3 - "$GATE_URL" "$market" <<'PY'
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

base_url = sys.argv[1].rstrip("/")
market = sys.argv[2]
namespace = "{http://www.sitemaps.org/schemas/sitemap/0.9}"


def fetch_xml(value):
    path = urllib.parse.urlsplit(value).path
    if not path.startswith("/"):
        raise SystemExit(f"unsafe sitemap path: {value}")
    with urllib.request.urlopen(base_url + path, timeout=240) as response:
        if response.status != 200:
            raise SystemExit(f"{path} answered {response.status}")
        return ET.fromstring(response.read())


index = fetch_xml("/sitemap.xml")
if index.tag != f"{namespace}sitemapindex":
    raise SystemExit("/sitemap.xml is not a sitemap index; cannot select a representative PDP")

product_shards = []
for location in index.findall(f"{namespace}sitemap/{namespace}loc"):
    if not location.text:
        continue
    value = location.text.strip()
    path = urllib.parse.urlsplit(value).path
    if f"/sitemaps/{market}-products-" in path:
        product_shards.append(value)

if not product_shards:
    raise SystemExit(f"no product sitemap shard found for market {market}")

for shard in product_shards:
    document = fetch_xml(shard)
    for location in document.findall(f"{namespace}url/{namespace}loc"):
        if not location.text:
            continue
        path = urllib.parse.urlsplit(location.text.strip()).path
        if path.startswith(f"/{market}/") and path != f"/{market}/products":
            print(path)
            raise SystemExit(0)

raise SystemExit(f"product sitemap shards contain no PDP for market {market}")
PY
}

# Fetch one representative HTML document, enumerate every CSS/JS chunk it
# advertises, and prove each chunk belongs to this build and is served locally.
gate_page_assets() {
	local path="$1" label="$2"
	local html html_size asset disk_asset width
	local css_count=0
	local js_count=0
	local -a assets=()

	[[ "$path" == /* && "$path" != *".."* ]] || die "$label has an unsafe gate path: $path"

	new_tmp; html=$TMP_PATH
	curl -fsS --max-time 25 "$GATE_URL$path" -o "$html" || die "$label did not respond at $path"
	html_size=$(stat -c '%s' -- "$html")
	(( html_size >= MIN_ASSET_BYTES )) || die "$label at $path returned only ${html_size} B"
	# `$RX(...)` is React's streamed error marker. A document can still answer 200
	# while discarding server-rendered content and falling back to the client, so
	# status and asset checks alone do not make it a healthy deployment.
	if grep -qF '$RX(' "$html"; then
		die "$label at $path contains a React streamed error marker (\$RX)"
	fi

	# Next 16 / Turbopack emits both styles and scripts under
	# /_next/static/chunks/. Query strings and fragments are intentionally
	# excluded: the on-disk lookup must name the exact immutable chunk.
	mapfile -t assets < <(
		grep -oE "/_next/static/[^\"'?#[:space:]<>]+\\.(css|js)" "$html" | sort -u
	)
	(( ${#assets[@]} > 0 )) || die "$label at $path references no CSS/JS chunks"

	for asset in "${assets[@]}"; do
		case "$asset" in
			*.css)
				css_count=$(( css_count + 1 ))
				if [[ -z "$CSS_PATH" ]]; then
					CSS_PATH="$asset"
				fi
				;;
			*.js) js_count=$(( js_count + 1 )) ;;
		esac

		if [[ "$asset" != /_next/static/* || "$asset" == *"/../"* ]]; then
			die "$label references an unsafe asset path: $asset"
		fi
		disk_asset="$GATE_DIR/.next/${asset#/_next/}"
		if [[ ! -f "$disk_asset" ]]; then
			die "$label references $asset, but it is absent from this build ($disk_asset)"
		fi
		if [[ -z "${CHECKED_BUILD_ASSETS[$asset]+x}" ]]; then
			require_local_build_asset "$asset" "$disk_asset"
			CHECKED_BUILD_ASSETS["$asset"]=1
		fi
	done

	for width in $(image_widths_in "$html"); do PAGE_IMAGE_WIDTHS["$width"]=1; done

	(( css_count > 0 )) || die "$label at $path references no CSS chunk"
	(( js_count > 0 )) || die "$label at $path references no JavaScript chunk"
	info "$label assets: ${css_count} CSS + ${js_count} JS references verified ($path)"

	# The bridge starts with a cold image cache, and so does the new server when it could not
	# take over the images of the displaced build (carry_image_cache). Use the already verified
	# HTML, before traffic moves. A slow CDN must never fail a gate.
	if [[ "$label" == homepage && "${MAKY_HERO_PREWARM:-1}" != 0 ]]; then
		timeout 6s python3 "$(dirname "${BASH_SOURCE[0]}")/warm-home-hero.py" "$GATE_URL" "$html" \
			|| warn "optional hero image warm-up skipped"
	fi
}

# The process under the gate answers a picture in every width its pages ask for, and in every one the shop has ever asked
# for. The picture is a file of its own, so a slow or broken image host fails nobody's gate. A live process that is still
# reading the image cache it took over answers none yet (index_image_cache has said so): that is no reason to roll back.
gate_images() {
	local width count=0
	if [[ "$GATE_URL" == "$LOCAL_URL" ]] && (( IMAGES_WAITING == 1 )); then
		warn "image widths not checked on $PM2_APP: it does not answer images yet"
		return 0
	fi
	for width in $(printf '%s\n' "${IMAGE_WIDTHS_EVER[@]}" "${!PAGE_IMAGE_WIDTHS[@]}" | sort -un); do
		if ! image_in_width "$GATE_URL" "$width"; then
			if [[ -n "${PAGE_IMAGE_WIDTHS[$width]+x}" ]]; then
				die "the pages ask for images in width $width and $GATE_URL does not serve it ($IMAGE_DETAIL)"
			fi
			die "width $width is asked for by pages open from an earlier build and by Google Images, and $GATE_URL does not serve it ($IMAGE_DETAIL) — src/lib/retired-image-widths.ts"
		fi
		count=$(( count + 1 ))
	done
	if image_in_width "$GATE_URL" "$IMAGE_WIDTH_NEVER" || [[ "$IMAGE_CODE" != 400 ]]; then
		die "an image in width $IMAGE_WIDTH_NEVER, which the shop never offers, should be refused with 400 ($IMAGE_DETAIL)"
	fi
	info "images: $count widths answered (${#PAGE_IMAGE_WIDTHS[@]} of them asked for by these pages), an unknown one refused"
}

# The rollback gate. Only things the artifact itself controls belong here: if nginx or
# the public network is broken, swapping the build back does not fix it and would throw
# away a verified artifact for nothing.
gate_artifact() {
	step "gate — $1"
	local pdp_path i
	local -a page_paths page_labels

	if ! pdp_path=$(discover_representative_pdp); then
		die "could not select a representative PDP from the local sitemap"
	fi
	[[ -n "$pdp_path" ]] || die "the representative PDP path is empty"

	page_paths=(
		"$SMOKE_PATH"
		"${SMOKE_PATH%/}/products"
		"$ASSET_GATE_CATEGORY_PATH"
		"$pdp_path"
	)
	page_labels=("homepage" "product listing" "category" "product detail")

	CHECKED_BUILD_ASSETS=()
	PAGE_IMAGE_WIDTHS=()
	CSS_PATH=""
	for i in "${!page_paths[@]}"; do
		gate_page_assets "${page_paths[$i]}" "${page_labels[$i]}"
	done
	if (( ${#CHECKED_BUILD_ASSETS[@]} == 0 )); then
		die "representative pages produced no unique build assets"
	fi
	info "build assets: ${#CHECKED_BUILD_ASSETS[@]} unique CSS/JS chunks verified on disk and over local HTTP"

	gate_images
	gate_routing
}

# The commit point: from here the new build stays, and nothing rolls back.
commit_point() {
	COMMITTED=1
	if [[ "$FLOW" == "bridge" ]]; then
		# DOWNTIME was taken when the gate on the live process passed with customers on the bridge (run_bridge).
		info "local gate passed — $PM2_APP was swapped in ${DOWNTIME}s behind the bridge. From here the new build stays."
	else
		DOWNTIME=$(( $(date +%s) - DOWN_FROM ))
		info "local gate passed — downtime ${DOWNTIME}s. From here the new build stays."
	fi
}

# Classic and restart: the live process is the thing being gated, and passing is the commit point.
gate_local() {
	GATE_URL="$LOCAL_URL"
	GATE_DIR="$APP_DIR"
	gate_artifact "local artifact"
	commit_point
}

# Routing behaviour the artifact is responsible for. Part of the rollback gate:
# a build that 404s its own logo, or stops 404ing junk, is a bad build.
#
# The dotted-path checks exist because the matcher used to exclude every path
# containing a dot, so /admin.php answered 200 with `index, follow` and a
# self-canonical. Re-introducing that exclusion is a one-character mistake and
# nothing else in this script would notice.
gate_routing() {
	local path code body count

	# Static assets and root metadata routes. Generated list, so this follows
	# public/ rather than a list somebody has to remember to update.
	local assets=()
	while IFS= read -r path; do assets+=("$path"); done < <(
		find "$GATE_DIR/public" -type f -printf '/%P\n' | sort
	)
	# An empty `find` would make the loop below iterate over nothing and still
	# print a reassuring count. Same defect shape as the sitemap check.
	(( ${#assets[@]} > 0 )) || die "no files found under $GATE_DIR/public — the static-asset check would pass vacuously"

	assets+=(/robots.txt /sitemap.xml /icon.png /apple-icon.png /opengraph-image.png /twitter-image.png /favicon.ico)

	for path in "${assets[@]}"; do
		code=$(http_code "$GATE_URL$path")
		[[ "$code" == "200" ]] || die "static asset $path answered $code — the matcher change has broken public/"
	done
	info "static assets and metadata routes: ${#assets[@]} × 200"

	# Junk must 404, including the dotted first segments that used to bypass the proxy.
	for path in /admin.php /wp-login.php /index.php /does.not.exist /does.not.exist/categories/x /wishlist; do
		code=$(http_code "$GATE_URL$path")
		[[ "$code" == "404" ]] || die "$path answered $code, expected 404 — the invalid-first-segment gate is open"
	done
	info "bogus paths (dotted and plain): 404"

	# Sitemap: reachable, parses, and not suspiciously short. A truncated sitemap
	# reads to Google as "the missing URLs are gone", and is indistinguishable
	# from a complete one without a floor to compare against.
	new_tmp; body=$TMP_PATH
	curl -fsS --max-time 25 "$GATE_URL/sitemap.xml" -o "$body" || die "/sitemap.xml did not respond"

	if [[ "$SITEMAP_GATE" == "index" ]]; then
		gate_sitemap_index_and_one_shard "$body"
	else
		gate_sitemap_full "$body"
	fi
	gate_client_navigation
}

# Every shard the index names, and the floor. On the live process (and on the bridge with BRIDGE_SITEMAP_GATE=full).
gate_sitemap_full() {
	local body="$1" count

	# This used to read:
	#     command -v xmllint >/dev/null && { xmllint --noout "$body" || die ... }
	# xmllint is not installed on this box, so the `&&` short-circuited and the
	# whole validity check evaporated — while the summary line below went on
	# printing "well-formed". A check that quietly passes when its tool is absent
	# is worse than no check: it manufactures confidence. python3 is stdlib here
	# and is asserted in preflight.
	#
	# Counting <loc> as ELEMENTS rather than grepping lines also stops the floor
	# depending on how the XML happens to be wrapped.
	#
	# Since COMMERCE-2 M5 /sitemap.xml is a <sitemapindex> over per-market shards
	# (/sitemaps/sk-products-1.xml, …). The floor applies to the URLs the shards list, not to
	# the handful of shard names in the index — counting those would fail every deploy — and
	# every shard must answer and parse, or the index advertises a broken file. Shards are
	# fetched from LOCAL_URL by path: the index names them absolutely, on the public host.
	count=$(python3 - "$body" "$GATE_URL" <<'PY' 2>&1
import sys, urllib.parse, urllib.request, xml.etree.ElementTree as ET
ns = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
root = ET.parse(sys.argv[1]).getroot()
if root.tag == f"{ns}sitemapindex":
    total = 0
    shards = [loc.text.strip() for loc in root.findall(f"{ns}sitemap/{ns}loc")]
    if not shards:
        raise SystemExit("the index names no shard")
    for shard in shards:
        url = sys.argv[2] + urllib.parse.urlsplit(shard).path
        with urllib.request.urlopen(url, timeout=240) as response:
            if response.status != 200:
                raise SystemExit(f"{url} answered {response.status}")
            total += len(ET.fromstring(response.read()).findall(f".//{ns}loc"))
    print(total)
else:
    print(len(root.findall(f".//{ns}loc")))
PY
	) || die "/sitemap.xml or one of its shards is broken: $count"
	[[ "$count" =~ ^[0-9]+$ ]] || die "/sitemap.xml could not be counted: $count"
	(( count >= MIN_SITEMAP_URLS )) || die "/sitemap.xml lists $count URLs, expected at least $MIN_SITEMAP_URLS"
	info "sitemap: parsed as XML, $count <loc> elements"
}

# The bridge's sitemap check (BRIDGE_SITEMAP_GATE=index): the index answers, parses and names shards, and one shard of
# it answers and parses with at least one <loc>. The shard is the first product shard of the smoke market, which
# discover_representative_pdp has just read, so the bridge walks no market for this that it had not walked already; an
# index without one gives its first shard. Reading every shard here meant walking the catalogue of all twelve markets on
# the bridge while customers were still on the live process (684 s on 2026-11-27): that read, and the floor
# MIN_SITEMAP_URLS, which applies to the whole sitemap and not to one shard, are left to the live process after the swap,
# still before the commit point.
gate_sitemap_index_and_one_shard() {
	local body="$1" market result
	market="${SMOKE_PATH#/}"
	market="${market%%/*}"
	result=$(python3 - "$body" "$GATE_URL" "$market" <<'PY' 2>&1
import sys, urllib.parse, urllib.request, xml.etree.ElementTree as ET
ns = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
root = ET.parse(sys.argv[1]).getroot()
if root.tag != f"{ns}sitemapindex":
    raise SystemExit("/sitemap.xml is not a sitemap index")
shards = [loc.text.strip() for loc in root.findall(f"{ns}sitemap/{ns}loc") if loc.text and loc.text.strip()]
if not shards:
    raise SystemExit("the index names no shard")
paths = [urllib.parse.urlsplit(shard).path for shard in shards]
wanted = f"/sitemaps/{sys.argv[3]}-products-1.xml"
path = wanted if wanted in paths else paths[0]
url = sys.argv[2] + path
with urllib.request.urlopen(url, timeout=240) as response:
    if response.status != 200:
        raise SystemExit(f"{url} answered {response.status}")
    locs = len(ET.fromstring(response.read()).findall(f".//{ns}loc"))
if locs == 0:
    raise SystemExit(f"{path} lists no <loc>")
print(f"{len(shards)} {path} {locs}")
PY
	) || die "/sitemap.xml or the shard it was checked by is broken: $result"
	[[ "$result" =~ ^([0-9]+)\ (/[^ ]+)\ ([0-9]+)$ ]] || die "/sitemap.xml could not be read: $result"
	info "sitemap: the index names ${BASH_REMATCH[1]} shards; ${BASH_REMATCH[2]} parsed, ${BASH_REMATCH[3]} <loc> elements"
	if [[ "$FLOW" == "rehearse" ]]; then
		info "sitemap: a rehearsal reads no other shard; a deploy reads every shard and the floor of $MIN_SITEMAP_URLS URLs on $PM2_APP before the commit point"
	elif [[ "$LIVE_FULL_SITEMAP" == "after-handback" ]]; then
		info "sitemap: every shard and the floor of $MIN_SITEMAP_URLS URLs are read on $PM2_APP once customers are back on it, before the commit point (LIVE_FULL_SITEMAP=after-handback)"
	else
		info "sitemap: every shard and the floor of $MIN_SITEMAP_URLS URLs are read on $PM2_APP after the swap, before the commit point (LIVE_FULL_SITEMAP=behind-bridge)"
	fi
}

gate_client_navigation() {
	local path code
	# Client-side navigation. The proxy matcher also fires for RSC and prefetch
	# requests, so a change there can break in-app navigation while every plain
	# page load still looks fine.
	#
	# Next 16.3 answers a request that carries `RSC: 1` but no `_rsc` with a 307 to
	# `?_rsc` (its cache-busting check); a browser sends `_rsc` itself. A probe that
	# took that 307 for a failure rolled back a healthy build on 2026-09-24. So follow
	# one redirect and require the RSC payload of the same path, not a status alone.
	local rsc final final_path ctype
	for path in "$SMOKE_PATH" "$SMOKE_PATH/products"; do
		rsc=$(curl -sS -o /dev/null -L --max-redirs 1 --max-time 25 -H 'RSC: 1' \
			-w '%{http_code}|%{content_type}|%{url_effective}' "$GATE_URL$path" 2>/dev/null || true)
		IFS='|' read -r code ctype final <<<"$rsc"
		code=${code:-000}
		final_path=${final#"$GATE_URL"}
		final_path=${final_path%%\?*}
		[[ "$code" == "200" && "$ctype" == text/x-component* && "$final_path" == "$path" ]] \
			|| die "RSC navigation to $path answered $code $ctype at $final — client-side routing is broken"
	done
	info "RSC navigation: 200 text/x-component"

	# The pages a customer actually needs.
	for path in "$SMOKE_PATH/products" /checkout; do
		code=$(http_code "$GATE_URL$path")
		[[ "$code" == "200" ]] || die "$path answered $code"
	done
	info "listing and checkout: 200"
}

# Post-commit. Failures are reported, never rolled back.
verify_external() {
	step "verify — nginx and the public URL"
	local ok=0
	# nginx with the real Host/SNI, but pinned to the local address so the check does not
	# depend on public DNS or routing.
	check_external "nginx (local, Host: $PUBLIC_HOST)" "${PUBLIC_URL}${SMOKE_PATH}" \
		--resolve "${PUBLIC_HOST}:443:${NGINX_LOCAL_IP}" || ok=1
	check_external "public page" "${PUBLIC_URL}${SMOKE_PATH}" || ok=1
	# The stylesheet as served publicly must be this build's own file, byte for byte (see fetch_ok).
	local css_bytes
	css_bytes=$(stat -c '%s' -- "$APP_DIR/.next/${CSS_PATH#/_next/}") || css_bytes=""
	if [[ -n "$css_bytes" && "$css_bytes" -gt 0 ]]; then
		WANT_BYTES="$css_bytes" check_external "public CSS" "${PUBLIC_URL}${CSS_PATH}" || ok=1
	else
		warn "public CSS: ${CSS_PATH:-no stylesheet recorded} is missing or empty on disk"
		ok=1
	fi
	if (( ok != 0 )); then
		warn "the artifact is verified locally — investigate nginx / DNS / network, not the build"
		return 1
	fi
	return 0
}

# Which markets came up indexable, read back from the process rather than assumed.
#
# MAKY_LIVE_MARKETS decides who Google may index. A misreading of it is invisible
# from the outside — the site is up either way — so the app prints its resolved
# split at boot (src/instrumentation.ts) and this compares that line with what
# .env asked for. A post-deploy check, not a rollback gate: the artifact is fine,
# the configuration is what is wrong, and exit 75 says exactly that.
market_state_from_env() {
	local envfile="$APP_DIR/.env"
	if [[ -f "$envfile" ]] && grep -q '^MAKY_LIVE_MARKETS=' "$envfile"; then
		grep '^MAKY_LIVE_MARKETS=' "$envfile" | tail -1 |
			sed -e 's/^MAKY_LIVE_MARKETS=//' -e 's/^["'\'']//' -e 's/["'\'']$//' |
			tr 'A-Z' 'a-z' | tr -d ' ' | tr ',' '\n' | grep -v '^$' | sort -u | paste -sd, -
	else
		printf 'sk'   # the built-in default in src/lib/market-state.ts
	fi
}

# Everything $PM2_APP has written since the offset start() recorded — this boot's
# log and nothing before it.
market_log_since_boot() {
	[[ -n "$MARKET_LOG_FILE" && -f "$MARKET_LOG_FILE" ]] || return 1
	tail -c "+$(( MARKET_LOG_OFFSET + 1 ))" "$MARKET_LOG_FILE" 2>/dev/null
}

check_market_state() {
	local line got unknown want since

	if ! since=$(market_log_since_boot); then
		err "no PM2 log baseline was taken at start — cannot tell this boot's market state from the last one"
		return 1
	fi

	line=$(grep -o '\[market-state\] live=[^ ]* preview=[^ ]* unknown=[^ ]*' <<<"$since" | tail -1)
	if [[ -z "$line" ]]; then
		err "this boot wrote no [market-state] line — cannot confirm which markets are indexable"
		return 1
	fi
	info "$line"

	# Same read-back for the existence gate. Whether it is armed, and for which
	# markets and families, is the single most consequential runtime setting on
	# this artifact — it must be visible in the deploy output, not inferred.
	local gate_line
	gate_line=$(grep -o '\[route-existence\] gate=[^ ]* markets=[^ ]* families=[^ ]*' <<<"$since" | tail -1)
	if [[ -z "$gate_line" ]]; then
		err "this boot wrote no [route-existence] line — cannot confirm whether the existence gate is armed"
		return 1
	fi
	info "$gate_line"

	unknown=$(sed -n 's/.*unknown=\([^ ]*\).*/\1/p' <<<"$line")
	if [[ -n "$unknown" ]]; then
		err "MAKY_LIVE_MARKETS names something that is not a market: ${unknown} — it was ignored, fix $APP_DIR/.env"
		return 1
	fi

	got=$(sed -n 's/.*live=\([^ ]*\).*/\1/p' <<<"$line" | tr ',' '\n' | grep -v '^$' | sort -u | paste -sd, -)
	want=$(market_state_from_env)
	if [[ "$got" != "$want" ]]; then
		err "indexable markets in use ($got) do not match $APP_DIR/.env ($want)"
		return 1
	fi

	info "indexable markets confirmed: ${got:-none}"
}

# Does any foreign market answer in Slovak?
#
# Four separate locale faults shipped to production and every one of them was found by the
# owner in his browser, not here — because the checks fetched pages the way a robot does. This
# one carries a cookie jar from /sk, `Accept-Language: sk-SK`, the RSC payload a click actually
# downloads, and a saved vehicle when `.env` supplies one. It reads the Slovak and the market's
# own value for each message key and only compares where the two differ, so it has no word list
# to rot.
#
# Post-deploy, not a rollback gate: a Slovak label is a real defect but swapping the artifact
# back does not fix it, and the build is otherwise serving correctly. Exit 75 says so.
check_market_language() {
	local script="$APP_DIR/scripts/checks/market-language.mjs" garage=""
	[[ -f "$script" ]] || { err "$script is missing"; return 1; }
	if [[ -f "$APP_DIR/.env" ]] && grep -q '^MAKY_SMOKE_GARAGE_COOKIE=' "$APP_DIR/.env"; then
		garage=$(grep '^MAKY_SMOKE_GARAGE_COOKIE=' "$APP_DIR/.env" | tail -1 | cut -d= -f2-)
	fi
	MAKY_SMOKE_GARAGE_COOKIE="$garage" node "$script" --base "$LOCAL_URL" | sed 's/^/    /'
	return "${PIPESTATUS[0]}"
}

write_deploy_log() {
	step "record"
	local snap_name="none" snap_mb=""
	if [[ -n "$SNAPSHOT" ]]; then
		snap_name=$(basename "$SNAPSHOT")
		snap_mb=$(du -sm -- "$SNAPSHOT" 2>/dev/null | cut -f1 || true)
	fi
	{
		echo ""
		echo "=== $(date -Is) ==="
		echo "git:      ${DEPLOY_SHA:0:7}  $(git log -1 --format=%s "$DEPLOY_SHA")"
		echo "BUILD_ID: $(cat "$APP_DIR/.next/BUILD_ID")"
		echo "built:    $(stat -c %y "$APP_DIR/.next/BUILD_ID")"
		echo "previous: ${PREV_BUILD_ID} from ${PREV_SHA}"
		echo "snapshot: ${snap_name}${snap_mb:+ (${snap_mb} MB)}"
		echo "disk:     $(df -Pm "$APP_DIR" | awk 'NR==2 {print $4}') MB free"
		echo "images:   ${IMAGES_NOTE:-none}"
		echo "flow:     ${FLOW}"
		echo "took:     ${SECONDS}s from the start of the run to this record"
		if [[ "$FLOW" == "bridge" ]]; then
			echo "bridge:   $(bridge_plan)"
			if [[ -n "$BRIDGE_WINDOW_S" ]]; then
				echo "window:   customers were on the bridge for ${BRIDGE_WINDOW_S}s (LIVE_FULL_SITEMAP=$LIVE_FULL_SITEMAP)"
			else
				echo "window:   customers are still on the bridge (LIVE_FULL_SITEMAP=$LIVE_FULL_SITEMAP)"
			fi
			echo "downtime: 0s for customers ($PM2_APP itself was swapped in ${DOWNTIME}s, behind the bridge)"
		else
			echo "downtime: ${DOWNTIME}s"
		fi
		echo "probes:   ${PROBE_SUMMARY:-not measured}"
		echo "mem_free: ${AVAIL_MEM_MB} MB at preflight"
		echo "note:     ${NOTE:-<none>}"
	} | sudo tee -a "$DEPLOY_LOG" >/dev/null || return 1
	info "appended to $DEPLOY_LOG"
}

# The snapshot is the artifact this run displaced plus whatever the server put into it while it ran: pages it
# rendered itself, and the optimised images when the new build did not take them over (carry_image_cache). None of
# that is needed to put it back, and before the page cache was kept in memory (cache-handler.mjs) it was most of the
# bytes: 16 GB beside a 130 MB build after three days.
# Runs after the commit point only, so a deploy that rolls back restores the snapshot as it was moved, with the
# optimised images it lent to the new build back in it (return_image_cache).
# scripts/ops/slim-next-dir.mjs says what it removes and why; it refuses anything that does not look like a snapshot.
slim_snapshot() {
	step "slim the snapshot"
	if [[ -z "$SNAPSHOT" || ! -d "$SNAPSHOT" ]]; then
		info "this run made no snapshot"
		return 0
	fi
	node "$SLIM_TOOL" "$SNAPSHOT" --apply
}

prune() {
	step "prune snapshots"
	local -a snaps=()
	mapfile -t snaps < <(find "$ROLLBACK_DIR" -maxdepth 1 -mindepth 1 -type d -name '.next.rollback-*' -printf '%T@ %p\n' 2>/dev/null | sort -rn | awk '{print $2}')
	local kept=0 rc=0 s
	for s in ${snaps+"${snaps[@]}"}; do
		# The pin marker is a sidecar, never a file inside the snapshot: a marker inside
		# would ride back into the live tree on a restore and pin the wrong snapshot next
		# time round.
		if [[ -e "${s}.keep" ]]; then
			info "pinned, keeping: $(basename "$s")"
			continue
		fi
		kept=$(( kept + 1 ))
		if (( kept > KEEP_SNAPSHOTS )); then
			if [[ "$s" != "$ROLLBACK_DIR/.next.rollback-"* ]]; then
				warn "refusing to remove an unexpected path: $s"
				rc=1
				continue
			fi
			info "pruning: $(basename "$s")"
			sudo rm -rf -- "$s" || rc=1
		fi
	done
	return "$rc"
}

# --- build aside: the scratch tree, the bridge, nginx --------------------------------------
# The classic flow builds in $APP_DIR with the live process stopped, which is where the 3 to 4
# minutes of 502 come from. These build next to it instead, so the live process keeps serving for
# the whole build and the switch is the only moment that matters. Why this is safe to do, and how
# each failure is undone: CLAUDE.md §13.2 and §13.8.

nginx_tool() {
	CANONICAL_ADDR="$CANONICAL_ADDR" BRIDGE_ADDR="$BRIDGE_ADDR" PROBE_ADDR="$PROBE_ADDR" \
	PUBLIC_HOST="$PUBLIC_HOST" PUBLIC_URL="$PUBLIC_URL" NGINX_LOCAL_IP="$NGINX_LOCAL_IP" \
	SMOKE_PATH="$SMOKE_PATH" "$NGINX_TOOL" "$@"
}

# What nginx is told right now, read from the file the tool owns: canonical-only, bridge-primary,
# absent or unknown. Never from a variable — a run killed in the middle of a switch cannot have
# updated one.
upstream_state() {
	local out
	out=$(nginx_tool status 2>/dev/null) || true
	sed -n 's/^state=//p' <<<"$out" | head -1
}

# The tool tests the configuration, reloads nginx, and only reports success once a request through
# nginx has been answered by the process the new state names. On failure it puts the old file back.
set_upstream() {
	local state="$1" rc=0
	nginx_tool set "$state" || rc=$?
	if (( rc >= 2 )); then
		err "nginx may be in an unknown state — look at it: $NGINX_TOOL status"
	fi
	return "$rc"
}

# Wait for the requests a process already holds to finish. nginx keeps a request on the process that
# took it, so after a switch the old one empties on its own; stopping it first would cut those requests.
drain_port() {
	local port="$1" budget="${2:-$DRAIN_TIMEOUT_S}" i n=0
	for ((i = 0; i < budget * 2; i++)); do
		n=$(ss -Htn state established "( sport = :${port} )" 2>/dev/null | wc -l) || n=0
		if (( n == 0 )); then
			return 0
		fi
		sleep 0.5
	done
	warn "$n connection(s) still open on port $port after ${budget}s — going on"
	return 0
}

# $BUILD_DIR sits in /opt, which belongs to root: the tree is emptied by the user who made it, and the
# directory itself goes with one non-recursive sudo (it is also what `install -d` needed to create it).
rm_scratch_tree() {
	local dir="$1"
	find "$dir" -mindepth 1 -delete || return 1
	sudo rmdir -- "$dir"
}

remove_scratch() {
	(( SCRATCH == 1 )) || return 0
	# Only a tree this script made (it leaves a marker), and never under a process that still uses it.
	if (( BRIDGE_UP == 1 )); then
		return 0
	fi
	if [[ -f "$BUILD_DIR/.maky-scratch" && "$BUILD_DIR" != "$APP_DIR" && "$BUILD_DIR" == /*/* ]]; then
		rm_scratch_tree "$BUILD_DIR" || { warn "could not remove $BUILD_DIR"; return 1; }
		info "removed $BUILD_DIR"
	else
		warn "not removing $BUILD_DIR: it is not a scratch tree this script made"
	fi
	SCRATCH=0
	return 0
}

# Customers back on the live process, then the bridge and the scratch tree go. Safe at any point and
# more than once: it looks at what is actually there. If nginx will not go back, nothing is stopped —
# the bridge may be what customers are being served by.
release_bridge() {
	local st
	if [[ "$FLOW" == "bridge" ]] && (( UPSTREAM_TOUCHED == 1 )); then
		st=$(upstream_state)
		if [[ "$st" == "bridge-primary" || "$st" == "unknown" ]]; then
			if ! set_upstream canonical-only; then
				RELEASE_FAILED=1
				err "customers are still on the bridge ($BRIDGE_URL): it and $BUILD_DIR are left running"
				err "  after checking that $LOCAL_URL answers:  $NGINX_TOOL set canonical-only"
				err "  then:  pm2 delete $BRIDGE_APP   and   sudo rm -rf $BUILD_DIR"
				return 1
			fi
			customers_back
		fi
	fi
	if (( BRIDGE_UP == 1 )); then
		if [[ "$FLOW" == "bridge" ]]; then
			drain_port "$BRIDGE_PORT"
		fi
		if pm2 delete "$BRIDGE_APP" >/dev/null 2>&1; then
			BRIDGE_UP=0
			info "bridge stopped"
		else
			warn "could not delete the PM2 app $BRIDGE_APP — $BUILD_DIR stays until it is gone"
		fi
	fi
	remove_scratch
}

# Which way to switch. Decided before anything is changed, and shown by the dry run.
resolve_flow() {
	local rc=0 out state=""
	if (( REHEARSE == 1 )); then
		FLOW="rehearse"
		FLOW_REASON="--rehearse: build aside and gate it on the spare port, switch nothing"
		return 0
	fi
	case "$MODE" in
		classic) FLOW="classic"; FLOW_REASON="--classic: stop, build in place, start"; return 0 ;;
		restart) FLOW="restart"; FLOW_REASON="--mode restart"; return 0 ;;
	esac

	# bridge, or auto: look at what nginx has.
	if [[ -x "$NGINX_TOOL" ]]; then
		out=$(nginx_tool status 2>&1) || rc=$?
		state=$(sed -n 's/^state=//p' <<<"$out" | head -1)
	else
		rc=2
	fi
	case "$rc" in
		0)
			[[ "$state" == "canonical-only" ]] \
				|| die "nginx is set to '$state', not canonical-only: an earlier deploy did not finish. Check that $LOCAL_URL answers, then run: $NGINX_TOOL set canonical-only"
			out=$(nginx_tool probe 2>&1) || true
			[[ "$out" == "200 $CANONICAL_ADDR" ]] \
				|| die "nginx's loopback listener ($PROBE_ADDR) answered '$out', expected '200 $CANONICAL_ADDR' — nginx was not reloaded after setup? Run: $NGINX_TOOL set canonical-only"
			FLOW="bridge"
			FLOW_REASON="nginx is prepared for a bridge (state canonical-only)"
			;;
		2)
			[[ "$MODE" != "bridge" ]] || die "--mode bridge needs nginx prepared once: $NGINX_TOOL setup --apply"
			FLOW="restart"
			FLOW_REASON="nginx is not prepared for a bridge ($NGINX_TOOL setup): a gap of the few seconds the server takes to boot"
			;;
		*)
			die "nginx is only partly prepared for a bridge: $NGINX_TOOL status; finish with: $NGINX_TOOL setup --apply, or go back with: $NGINX_TOOL revert --apply"
			;;
	esac
}

# Relative paths in .env resolve against the working directory, and the bridge's is not $APP_DIR.
# Prints the NAMES of such variables, never a value.
relative_env_paths() {
	local line name value
	[[ -f "$APP_DIR/.env" ]] || return 0
	while IFS= read -r line; do
		line="${line#"${line%%[![:space:]]*}"}"
		line="${line#export }"
		[[ "$line" =~ ^([A-Z][A-Z0-9_]*(_PATH|_DIR))=(.*)$ ]] || continue
		name="${BASH_REMATCH[1]}"
		value=$(sed -e "s/^[\"']//" -e "s/[\"']\$//" <<<"${BASH_REMATCH[3]}")
		if [[ -n "$value" && "$value" != /* && "$value" != *://* ]]; then
			printf '%s\n' "$name"
		fi
	done <"$APP_DIR/.env"
}

# Whether PM2 has an app of that name: 0 yes, 1 no, 2 its list could not be read. Taken from the list,
# not from the exit status of `pm2 describe`, so a missing app can never be mistaken for a present one.
pm2_has_app() {
	pm2 jlist 2>/dev/null | python3 -c '
import json, sys
try:
    apps = json.load(sys.stdin)
except Exception:
    sys.exit(2)
sys.exit(0 if any(a.get("name") == sys.argv[1] for a in apps) else 1)
' "$1"
}

port_in_use() {
	(exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

preflight_aside() {
	step "preflight — build aside"
	local cmd name rc
	for cmd in tar nice cp install mv rm stat; do
		command -v "$cmd" >/dev/null || die "$cmd not found in PATH — the build-aside flow depends on it"
	done
	if [[ "$FLOW" == "bridge" || "$FLOW" == "rehearse" ]]; then
		for cmd in ss env pkill; do
			command -v "$cmd" >/dev/null || die "$cmd not found in PATH — the bridge depends on it"
		done
		check_bridge_settings
	fi

	[[ "$BUILD_DIR" == /*/* ]] || die "BUILD_DIR must be an absolute path with a parent directory, got '$BUILD_DIR'"
	case "$BUILD_DIR/" in
		"$APP_DIR"/*) die "BUILD_DIR ($BUILD_DIR) is inside APP_DIR — the build would sit under the live tree" ;;
	esac
	case "$APP_DIR/" in
		"$BUILD_DIR"/*) die "APP_DIR is inside BUILD_DIR ($BUILD_DIR)" ;;
	esac
	if [[ ! -f "$APP_DIR/.env" ]]; then
		warn "no $APP_DIR/.env — the build and the bridge would run without configuration"
	fi
	while IFS= read -r name; do
		warn ".env: $name holds a relative path; it resolves against the working directory, which is $BUILD_DIR for the bridge — make it absolute"
	done < <(relative_env_paths)

	if [[ "$FLOW" == "bridge" || "$FLOW" == "rehearse" ]]; then
		rc=0
		pm2_has_app "$BRIDGE_APP" || rc=$?
		case "$rc" in
			0)
				# Customers are never on it here: a bridge flow has just checked that nginx is on the live
				# process, and a rehearsal looks below.
				if [[ "$FLOW" == "rehearse" && "$(upstream_state)" == "bridge-primary" ]]; then
					die "nginx is pointed at $BRIDGE_APP: customers may be on it — see $NGINX_TOOL status"
				fi
				warn "$BRIDGE_APP is registered with PM2 (left by an earlier run) — deleting it"
				pm2 delete "$BRIDGE_APP" >/dev/null 2>&1 || die "could not delete the old $BRIDGE_APP"
				;;
			1) ;;
			*) die "cannot read PM2's process list (pm2 jlist) — not starting a bridge blind" ;;
		esac
		if port_in_use "$BRIDGE_PORT"; then
			die "port $BRIDGE_PORT is in use — the bridge needs it (BRIDGE_PORT picks another)"
		fi
		info "bridge port $BRIDGE_PORT is free"
	fi
}

prepare_scratch() {
	step "scratch tree"
	if [[ -e "$BUILD_DIR" ]]; then
		if [[ -f "$BUILD_DIR/.maky-scratch" ]]; then
			warn "removing a scratch tree left by an earlier run"
		elif [[ -d "$BUILD_DIR" && -z "$(find "$BUILD_DIR" -mindepth 1 -print -quit)" ]]; then
			# What a plain `rm -rf` by the deploy user leaves behind: /opt is root's, so the emptied directory stays.
			info "removing an empty $BUILD_DIR left by an earlier run"
		else
			die "$BUILD_DIR exists and is not a scratch tree of this script — move it away"
		fi
		rm_scratch_tree "$BUILD_DIR" || die "could not remove the old $BUILD_DIR"
	fi
	# The parent (/opt) belongs to root; the tree itself belongs to whoever builds in it.
	sudo install -d -o "$(id -u)" -g "$(id -g)" -m 0755 "$BUILD_DIR" || die "could not create $BUILD_DIR"
	: >"$BUILD_DIR/.maky-scratch"
	SCRATCH=1

	# One filesystem, or installing the finished build would be a slow copy instead of a rename.
	[[ "$(stat -c %d "$BUILD_DIR")" == "$(stat -c %d "$APP_DIR")" ]] \
		|| die "$BUILD_DIR and $APP_DIR are on different filesystems — installing the build would copy it"

	# The commit as git has it, not the working tree: that is what MAKY_DEPLOY_META will say was built.
	git -C "$APP_DIR" archive --format=tar "$DEPLOY_SHA" | tar -x -C "$BUILD_DIR" || die "could not export ${DEPLOY_SHA:0:7} into $BUILD_DIR"
	# Dependencies are copied, never installed: this script installs nothing (see preflight).
	cp -a --reflink=auto -- "$APP_DIR/node_modules" "$BUILD_DIR/node_modules" || die "could not copy node_modules"
	# Every file Next reads at build and at start, so the bridge is configured exactly as the live process is.
	local envfile
	for envfile in .env .env.local .env.production .env.production.local; do
		if [[ -f "$APP_DIR/$envfile" ]]; then
			cp -p -- "$APP_DIR/$envfile" "$BUILD_DIR/$envfile" || die "could not copy $envfile"
		fi
	done
	info "scratch tree ready: $BUILD_DIR"
}

# A finished build names its own location in exactly two files (required-server-files.json and .js).
# Anything else that carries it would still point at the scratch tree after the move.
audit_relocatable() {
	local stray
	stray=$(grep -rIlF -- "$BUILD_DIR" "$BUILD_DIR/.next" --exclude='*.map' --exclude-dir=cache 2>/dev/null \
		| grep -v -E '/required-server-files\.(json|js)$' || true)
	if [[ -n "$stray" ]]; then
		err "the build carries its own location ($BUILD_DIR) in files other than required-server-files:"
		printf '%s\n' "$stray" | head -10 >&2
		return 1
	fi
	info "relocatable: the build's own path is only in required-server-files"
}

build_aside() {
	step "build — in $BUILD_DIR, the live site keeps serving"
	info "log: $BUILD_LOG (nice $BUILD_NICE)"
	if ! (cd "$BUILD_DIR" && nice -n "$BUILD_NICE" pnpm build) 2>&1 | tee "$BUILD_LOG"; then
		die "pnpm build failed — see $BUILD_LOG"
	fi
	[[ -f "$BUILD_DIR/.next/BUILD_ID" ]] || die "build finished but there is no .next/BUILD_ID"
	info "new BUILD_ID $(cat "$BUILD_DIR/.next/BUILD_ID")"
	audit_relocatable || die "the build cannot be moved into $APP_DIR safely (CLAUDE.md §13.8)"
}

# `next build` leaves its own bookkeeping in .next/cache/turbopack, and `next start` never reads it. It would be
# installed beside the build and then carried into every snapshot (141 MB on a build of this repository in a
# sandbox, 2026-10-12). What goes live is made without it, and the gate that runs on the live process after the
# install is what proves the build serves without it.
drop_compile_cache() {
	local dir="$1" mb
	[[ -d "$dir/cache/turbopack" ]] || return 0
	mb=$(du -sm -- "$dir/cache/turbopack" | cut -f1)
	rm -rf -- "$dir/cache/turbopack" || die "could not remove $dir/cache/turbopack"
	info "the build that goes live is made without its compile cache (cache/turbopack, ${mb} MB): next start does not read it"
}

# The bridge writes into the .next it serves (ISR shells, the image cache). What goes into $APP_DIR is a
# copy taken before the bridge existed, so the live process starts from the build exactly as it was made.
# Which Next made the build in $1, from the file every build leaves (diagnostics/framework.json). Nothing when it
# cannot be read.
next_version_of() {
	python3 - "$1/diagnostics/framework.json" 2>/dev/null <<'PY' || true
import json, sys

try:
    with open(sys.argv[1], encoding="utf-8") as handle:
        version = json.load(handle).get("version")
    if isinstance(version, str) and version.strip():
        print(version.strip())
except Exception:
    pass
PY
}

# Refuses settings for the image cache that would not do what they say, before anything is started.
check_image_settings() {
	case "$CARRY_IMAGE_CACHE" in
		0|1) ;;
		*) die "CARRY_IMAGE_CACHE must be 1 (the new process takes over the optimised images) or 0 (it starts without them); got '$CARRY_IMAGE_CACHE'" ;;
	esac
	[[ "$IMAGE_CARRY_MAX" =~ ^[1-9][0-9]*$ ]] \
		|| die "IMAGE_CARRY_MAX must be a whole number of images, 1 or more; got '$IMAGE_CARRY_MAX'"
	[[ "$IMAGE_INDEX_WAIT_S" =~ ^[1-9][0-9]*$ ]] \
		|| die "IMAGE_INDEX_WAIT_S must be a whole number of seconds, 1 or more; got '$IMAGE_INDEX_WAIT_S'"
	[[ "$IMAGE_INDEX_PROBE" == /_next/image\?* && "$IMAGE_INDEX_PROBE" =~ [?\&]w=[0-9]+ ]] \
		|| die "IMAGE_INDEX_PROBE must be a /_next/image request of this server with a width; got '$IMAGE_INDEX_PROBE'"
}

# How many optimised images a cache directory holds: one directory an image, counted by name and not read.
images_in() { find "$1" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l; }

# The optimised images are the one thing the displaced server made that the new one can use as it is. Without them
# every image of every market is fetched and encoded again after each deploy (AVIF, the slow one, first), for hours.
# They are moved, never copied (one filesystem, so a rename), between the stop of the old process and the start of
# the new one, when nobody writes there. Only cache/images: the rest of the build's cache stays as the build made it
# (a warm fetch cache once baked an outdated CMS document into a build, CLAUDE.md §13.2). Only between builds of the
# same Next: what another version would make of these files is not known, and a file it cannot read would never be
# evicted. And no more of them than a process can index in reasonable time (IMAGE_CARRY_MAX). Nothing here can fail a deploy: whatever goes wrong, the new process starts without images, as before.
carry_image_cache() {
	local from="$SNAPSHOT/cache/images" to="$APP_DIR/.next/cache/images" old new images
	IMAGES_CARRIED=0
	IMAGES_NOTE="none: the displaced build had no image cache"
	[[ -n "$SNAPSHOT" && -d "$from" ]] || return 0
	if [[ "$CARRY_IMAGE_CACHE" != 1 ]]; then
		IMAGES_NOTE="not carried over (CARRY_IMAGE_CACHE=$CARRY_IMAGE_CACHE)"
		info "the optimised images stay with the snapshot (CARRY_IMAGE_CACHE=$CARRY_IMAGE_CACHE): $PM2_APP starts without them"
		return 0
	fi
	old=$(next_version_of "$SNAPSHOT")
	new=$(next_version_of "$APP_DIR/.next")
	if [[ -z "$old" || -z "$new" || "$old" != "$new" ]]; then
		IMAGES_NOTE="not carried over (made by Next ${old:-unknown}, this build is Next ${new:-unknown})"
		info "the optimised images stay with the snapshot: Next ${old:-unknown} made them and this build is Next ${new:-unknown}"
		return 0
	fi
	images=$(images_in "$from") || images=0
	if (( images > IMAGE_CARRY_MAX )); then
		IMAGES_NOTE="not carried over ($images images, more than IMAGE_CARRY_MAX=$IMAGE_CARRY_MAX)"
		info "the optimised images stay with the snapshot: $images of them, more than a new process should read at its start (IMAGE_CARRY_MAX=$IMAGE_CARRY_MAX)"
		return 0
	fi
	if [[ -e "$to" ]]; then
		IMAGES_NOTE="not carried over (the new build already has an image cache)"
		warn "the new build already has $to — the optimised images of the displaced build stay with the snapshot"
		return 0
	fi
	if mkdir -p -- "$APP_DIR/.next/cache" && mv -T -- "$from" "$to"; then
		IMAGES_CARRIED=1
		IMAGES_NOTE="carried over"
		info "the optimised images of the displaced build are in the new one (cache/images)"
	else
		IMAGES_NOTE="not carried over (the move failed)"
		warn "could not move the optimised images into the new build — $PM2_APP starts without them"
	fi
	return 0
}

# The other direction, before the old build goes back: its images go back into it, with what the new process added
# to them in the meantime (the same kind of file, written by the same Next). A failure here costs the restored
# process its optimised images and nothing else.
return_image_cache() {
	(( IMAGES_CARRIED == 1 )) || return 0
	IMAGES_CARRIED=0
	local from="$APP_DIR/.next/cache/images" to="$SNAPSHOT/cache/images"
	if [[ -d "$from" && -d "$SNAPSHOT" && ! -e "$to" ]] \
		&& mkdir -p -- "$SNAPSHOT/cache" 2>/dev/null && mv -T -- "$from" "$to" 2>/dev/null; then
		info "the optimised images went back into the snapshot"
	else
		warn "could not move the optimised images back — the restored build makes them again on demand"
	fi
	return 0
}

# Next indexes the image cache it finds once per process, at the first /_next/image request: it reads every file
# there, one after another, and answers no image before it is done. With the images of the displaced build in place
# that is seconds to half a minute (IMAGE_INDEX_WAIT_S above), so the deploy asks for one small image itself and
# waits for the answer: in bridge mode customers are still on the bridge, which has no such index to build. Pages
# are answered all the while; only images wait. Reports, never fails: the index is built whether or not this waits.
index_image_cache() {
	(( IMAGES_CARRIED == 1 )) || return 0
	step "image cache"
	local dir="$APP_DIR/.next/cache/images" entries mb code from took
	entries=$(images_in "$dir") || entries="?"
	mb=$(du -sm -- "$dir" 2>/dev/null | cut -f1) || mb=""
	info "taken over from the displaced build: ${entries} images, ${mb:-?} MB"
	from=$(date +%s)
	code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time "$IMAGE_INDEX_WAIT_S" \
		-H 'Accept: image/avif,image/webp,*/*' "$LOCAL_URL$IMAGE_INDEX_PROBE" 2>/dev/null) || code=000
	took=$(( $(date +%s) - from ))
	if [[ "$code" == 200 ]]; then
		IMAGES_NOTE="carried over: ${entries} images, ${mb:-?} MB; $PM2_APP answered an image after ${took}s"
		info "$PM2_APP answered an image after ${took}s: its index of them is built"
	else
		IMAGES_NOTE="carried over: ${entries} images, ${mb:-?} MB; $PM2_APP did not answer an image within ${took}s (HTTP $code)"
		IMAGES_WAITING=1
		warn "$PM2_APP did not answer $IMAGE_INDEX_PROBE within ${took}s (HTTP $code) — images may wait until its index of the image cache is built; going on"
	fi
	return 0
}

make_pristine() {
	local pristine="$BUILD_DIR/.next.pristine"
	step "clean copy for $APP_DIR"
	cp -a -- "$BUILD_DIR/.next" "$pristine" || die "could not copy the finished build"
	drop_compile_cache "$pristine"
	NEW_NEXT="$pristine"
	info "kept a clean copy of the build"
}

# The only place a finished build names where it lives. Rewritten after the move so the files say
# what is true; the gate on the live process is what proves the moved build works.
rewrite_build_paths() {
	local dir="$1" from="$2" to="$3"
	python3 - "$dir" "$from" "$to" <<'PY'
import json, os, sys

directory, old, new = sys.argv[1:4]
for name in ("required-server-files.json", "required-server-files.js"):
    path = os.path.join(directory, name)
    if not os.path.isfile(path):
        continue
    with open(path, encoding="utf-8") as handle:
        text = handle.read()
    if old not in text:
        continue
    text = text.replace(old, new)
    if name.endswith(".json"):
        json.loads(text)  # still valid JSON, or this raises and the deploy is refused
    scratch = path + ".tmp"
    with open(scratch, "w", encoding="utf-8") as handle:
        handle.write(text)
    os.replace(scratch, path)
    print(f"    {name}: {old} -> {new}")
PY
}

# The brief moment the live process is not serving. In bridge mode nobody is looking at it: customers
# are on the bridge. In restart mode this IS the gap.
swap_in_new_build() {
	step "put $PM2_APP on the new build"
	DOWN_FROM=$(date +%s)
	CANONICAL_STOPPED=1
	pm2 stop "$PM2_APP" >/dev/null
	info "$PM2_APP stopped"

	if [[ -e "$APP_DIR/.next" ]]; then
		local name
		name=$(snapshot_name)
		[[ ! -e "$name" ]] || die "snapshot already exists: $name"
		# -T so an existing target is never treated as a directory to nest .next inside.
		sudo mv -T -- "$APP_DIR/.next" "$name"
		SNAPSHOT="$name"
		info "snapshot: $(basename "$SNAPSHOT")"
	else
		warn "no .next to snapshot"
	fi

	mv -T -- "$NEW_NEXT" "$APP_DIR/.next"
	NEW_NEXT=""
	rewrite_build_paths "$APP_DIR/.next" "$BUILD_DIR" "$APP_DIR"
	carry_image_cache
	start
	index_image_cache
}

# A bridge that is up and still not ready, asked about itself before the exit handler removes it: what PM2
# says of it (status, restarts, how long it has been up: never its environment, which holds secrets), whether
# its port takes connections, and one more request with the headers and the start of the body it gets. The
# static route answers or does not whatever the market logic does, so it says whether the process serves at all.
show_bridge_state() {
	local hdr body rc=0 line
	new_tmp; hdr=$TMP_PATH
	new_tmp; body=$TMP_PATH
	{
		printf '    the bridge as PM2 sees it: '
		pm2 jlist 2>/dev/null | python3 -c '
import json, sys, time
try:
    apps = json.load(sys.stdin)
except Exception:
    print("its list could not be read")
    sys.exit(0)
for a in apps:
    if a.get("name") != sys.argv[1]:
        continue
    env = a.get("pm2_env", {})
    up = env.get("pm_uptime")
    age = "unknown" if not isinstance(up, (int, float)) else "%d s" % max(0, int(time.time() - up / 1000))
    print("status=%s restarts=%s up=%s pid=%s" % (env.get("status", "?"), env.get("restart_time", "?"), age, a.get("pid", "?")))
    break
else:
    print("not in its list")
' "$BRIDGE_APP" || echo "unreadable"
		if port_in_use "$BRIDGE_PORT"; then
			printf '    port %s: takes connections\n' "$BRIDGE_PORT"
		else
			printf '    port %s: refuses connections\n' "$BRIDGE_PORT"
		fi
		printf '    %s/robots.txt: %s\n' "$BRIDGE_URL" "$(http_code "$BRIDGE_URL/robots.txt")"
		rc=0
		curl -sS -D "$hdr" -o "$body" --max-time 25 "$BRIDGE_URL$SMOKE_PATH" 2>/dev/null || rc=$?
		printf '    %s%s once more (curl exit %s), its headers:\n' "$BRIDGE_URL" "$SMOKE_PATH" "$rc"
		head -n 20 -- "$hdr" 2>/dev/null | tr -d '\r' | grep -v -i '^set-cookie:' | sed 's/^/      /' || true
		printf '    and the first 300 bytes of its body:\n'
		head -c 300 -- "$body" 2>/dev/null | tr -c '[:print:]\n' '?' | sed 's/^/      /' || true
		printf '\n'
	} >&2
}

start_bridge() {
	step "bridge on $BRIDGE_URL"
	# The bridge writes into files of this run. PM2 never truncates the logs it keeps in its own directory,
	# so a bridge an earlier deploy started would still be in them, and what this bridge printed at boot
	# (check_categories_loaded) has to be this boot's and nothing older. They sit beside the build log, which
	# is named after the minute of the run, and stay when the run ends: a bridge that fails is read from them.
	BRIDGE_OUT_LOG="${BUILD_LOG}.bridge-out"
	BRIDGE_ERR_LOG="${BUILD_LOG}.bridge-err"
	rm -f -- "$BRIDGE_OUT_LOG"* "$BRIDGE_ERR_LOG"*
	# A clean environment, like the live process now: see pm2_clean. Before 2026-10-06 the live process
	# carried the variables of whichever shell had registered it, tokens of an agent session included.
	#
	# Started the way the live process is, `next start -p <port>`, and with no -H. The first --rehearse on the
	# box (2026-10-06) had -H 127.0.0.1 here and every market page answered a 301 to itself: Next hands the proxy
	# a URL whose host it has turned from 127.0.0.1 into `localhost`, and calls a rewrite internal only when its
	# origin equals the one built from -H, so /sk -> /sk-eur counted as an outside address, was fetched from the
	# bridge itself and was sent back to /sk by the proxy's own rule for the channel path. With no -H both sides say
	# localhost. The price: the bridge listens on every interface for the minutes it runs, as the live process
	# does on its port all the time.
	#
	# Lighter on Saleor than the live process, which serves every customer while this one boots: see
	# BRIDGE_SALEOR_MAX_CONCURRENT and BRIDGE_SITEMAP_PREWARM.
	local overrides
	local -a extra=()
	overrides=$(bridge_env)
	[[ -z "$overrides" ]] || mapfile -t extra <<<"$overrides"
	pm2_clean ${extra[@]+"${extra[@]}"} start npm --name "$BRIDGE_APP" --cwd "$BUILD_DIR" \
		--output "$BRIDGE_OUT_LOG" --error "$BRIDGE_ERR_LOG" \
		-- start -- -p "$BRIDGE_PORT" >/dev/null \
		|| die "pm2 could not start the bridge"
	BRIDGE_UP=1
	if ! wait_ready_at "$BRIDGE_URL"; then
		show_bridge_state
		die "the bridge did not answer on $BRIDGE_URL$SMOKE_PATH within ${READY_TIMEOUT_S}s$(ready_detail) (its log: $BRIDGE_ERR_LOG, $BRIDGE_OUT_LOG)"
	fi
	info "the bridge answers on $BRIDGE_URL$SMOKE_PATH"
	report_environment "the bridge" "$BUILD_DIR" "$overrides"
	report_bridge_queue
}

# What the bridge says its Saleor queue is, read from its own boot line (`[saleor-queue] max_concurrent=N`, printed by
# src/instrumentation.ts), not from what it was given: the number it runs with is the one that reaches Saleor, and the
# one a measurement of the deploy has to name. Warns, never fails: a bridge on the queue .env gives is the default.
report_bridge_queue() {
	local line seen="" waited=0
	# The line comes at boot, before the port answers; a moment's grace for a log file that is written late.
	while (( waited <= 5 )); do
		line=$(bridge_log_text | grep -E '^\[saleor-queue\] max_concurrent=' | tail -n 1 || true)
		[[ -z "$line" ]] || break
		sleep 1
		waited=$((waited + 1))
	done
	if [[ -z "$line" ]]; then
		warn "the bridge printed no [saleor-queue] line: what its Saleor queue is cannot be read back"
		return 0
	fi
	seen="${line#*max_concurrent=}"
	seen="${seen%% *}"
	if [[ -z "$BRIDGE_SALEOR_MAX_CONCURRENT" ]]; then
		info "the bridge's Saleor queue: $seen slots (its own boot line; BRIDGE_SALEOR_MAX_CONCURRENT is empty, so what .env says)"
	elif [[ "$seen" == "$BRIDGE_SALEOR_MAX_CONCURRENT" ]]; then
		info "the bridge's Saleor queue: $seen slots (its own boot line)"
	else
		warn "the bridge's Saleor queue is $seen slots, not the $BRIDGE_SALEOR_MAX_CONCURRENT it was given (its own boot line: $line)"
	fi
}

gate_bridge() {
	GATE_URL="$BRIDGE_URL"
	GATE_DIR="$BUILD_DIR"
	SITEMAP_GATE="$BRIDGE_SITEMAP_GATE"
	gate_artifact "the bridge, before any customer is sent to it"
	SITEMAP_GATE="full"
}

# --- what the new process has to show before customers are sent to it -----------------------
# Everything the bridge has printed since it started. Its log files are this run's own (start_bridge).
bridge_log_text() {
	[[ -n "$BRIDGE_OUT_LOG" ]] || return 1
	cat -- "$BRIDGE_OUT_LOG"* 2>/dev/null
}

# The end of what the bridge wrote, for a failure: the bridge is deleted and the scratch tree removed
# before anyone can ask it, and what it said is the only evidence of why it did not come up.
show_bridge_log() {
	local f
	[[ -n "$BRIDGE_OUT_LOG" ]] || return 0
	for f in "$BRIDGE_ERR_LOG" "$BRIDGE_OUT_LOG"; do
		[[ -s "$f" ]] || continue
		printf '    the last lines of %s:\n' "$f" >&2
		tail -n 15 -- "$f" 2>/dev/null | sed 's/^/      /' >&2 || true
	done
}

# The server reads the category list from Saleor at boot and prints what it will route, in one line:
#
#   [live-categories] floor=30 live=0 refused=0 loaded=yes
#
# `loaded=no` is a Saleor that did not answer in the few seconds boot waits for it. The build's own list
# still answers, so no customer sees anything wrong, and the load is retried in the background: the retry
# prints `Saleor answered again` when it works, and it runs when a request reaches a market URL, which is
# what the nudge below is for. A process that has not read the list from Saleor is not what the deploy
# meant to ship, so before customers are sent to it that is a failure and not a remark.
#
# Only a build that has the module is asked. $1 is the tree it was built from, $2 says who is being asked,
# $3 is the address to nudge a retry with, $4 names the function that prints what that process has written
# since it booted.
check_categories_loaded() {
	local tree="$1" who="$2" url="$3" reader="$4"
	local deadline since line refused

	if [[ ! -f "$tree/src/lib/live-categories.ts" ]]; then
		info "$who: this build does not read categories from Saleor — nothing to read back"
		return 0
	fi
	deadline=$(( SECONDS + CATEGORIES_WAIT_S ))
	while :; do
		since=$("$reader" 2>/dev/null || true)
		line=$(grep -o '\[live-categories\] \(floor=[0-9]* live=[0-9]* refused=[0-9]* loaded=[a-z]*\|no Saleor endpoint configured\)' <<<"$since" | tail -1 || true)
		case "$line" in
			*"no Saleor endpoint configured")
				err "$who: [live-categories] no Saleor endpoint is configured — NEXT_PUBLIC_SALEOR_API_URL is missing from its environment (.env)"
				return 1 ;;
			*"loaded=yes")
				info "$who: $line"
				refused=$(sed -n 's/.* refused=\([0-9]*\) .*/\1/p' <<<"$line")
				if [[ "$refused" != "0" ]]; then
					warn "$who: refused=$refused — that many categories Saleor holds are not routed at the root (a product holds the slug, or it names a route); the log names them: grep '\[live-categories\]'"
				fi
				return 0 ;;
			*"loaded=no")
				if grep -q '\[live-categories\] Saleor answered again' <<<"$since"; then
					info "$who: $line, then Saleor answered again — the list was read"
					return 0
				fi
				curl -sS -o /dev/null --max-time 10 "$url$SMOKE_PATH" 2>/dev/null || true ;;
		esac
		if (( SECONDS >= deadline )); then
			if [[ -z "$line" ]]; then
				err "$who wrote no [live-categories] line within ${CATEGORIES_WAIT_S}s of its start — cannot tell which categories it routes"
			else
				err "$who could not read the category list from Saleor within ${CATEGORIES_WAIT_S}s ($line): it would route only the categories of the build"
			fi
			return 1
		fi
		sleep 3
	done
}

# What the release manifest has given a process, as CFM reads it (SYNC-1). CFM publishes the catalogue text
# per market and the fitment dataset as files named by a manifest; a process takes them in the background of
# its first requests, from the cache of the last verified release and then from the network, and reports what
# it serves on /api/catalog/status. CFM calls a release adopted only when every live process says so.
catalog_status_of() {
	curl -fsS --max-time 10 "$1/api/catalog/status" 2>/dev/null
}

# Two of those documents side by side: $1 is the process customers are on, $2 the one about to get them,
# $3 and $4 their names for the messages. Prints what it found and returns
#   0  the second serves what the first adopted from the manifest, or something newer (or the first adopted nothing)
#   1  the second is still behind, or does not answer yet: the first pass of a fresh process takes a while
#   2  it is configured differently, which waiting does not change
#   3  the first serves no catalogue status, so there is nothing to compare
# Only what a process took from the manifest is compared. What it holds from the older MAKY_CATALOG_CONTENT_*
# settings depends on which pages it happened to render, so a cold process and a warm one differ there for no reason.
compare_catalog_status() {
	python3 -c '
import json, sys

ARTIFACT = "MAKY_STOREFRONT_CATALOG_STATUS"
ref_label, cand_label = sys.argv[3], sys.argv[4]

def load(raw):
    try:
        doc = json.loads(raw)
    except Exception:
        return None
    return doc if isinstance(doc, dict) and doc.get("artifact") == ARTIFACT else None

def table(value):
    return value if isinstance(value, dict) else {}

def adopted(item):
    return isinstance(item, dict) and item.get("source") == "manifest" and bool(item.get("sha256"))

def release(item):
    value = item.get("release") if isinstance(item, dict) else None
    return value if isinstance(value, int) and not isinstance(value, bool) else -1

def lag(name, ref, cand):
    if not adopted(ref):
        return None
    if not adopted(cand):
        return "%s: %s serves release %d from the manifest, %s serves none yet" % (name, ref_label, release(ref), cand_label)
    if cand.get("sha256") != ref.get("sha256") and release(cand) <= release(ref):
        return "%s: %s serves release %d, %s serves release %d" % (name, cand_label, release(cand), ref_label, release(ref))
    return None

ref, cand = load(sys.argv[1]), load(sys.argv[2])
if ref is None:
    print("%s serves no catalogue status" % ref_label)
    sys.exit(3)
if cand is None:
    print("%s serves no catalogue status document" % cand_label)
    sys.exit(1)

ref_on = bool(table(ref.get("capabilities")).get("contentByTarget"))
cand_on = bool(table(cand.get("capabilities")).get("contentByTarget"))
if ref_on and not cand_on:
    print("%s follows the release manifest and %s does not: MAKY_RELEASE_MANIFEST_URL is not in its environment (.env)" % (ref_label, cand_label))
    sys.exit(2)
if not ref_on:
    if cand_on:
        print("the release manifest is off in %s and on in %s (.env changed after %s started); nothing to compare" % (ref_label, cand_label, ref_label))
    else:
        print("the release manifest is off in both")
    sys.exit(0)

problems = []
ref_targets = table(table(ref.get("content")).get("targets"))
cand_targets = table(table(cand.get("content")).get("targets"))
count = 0
for market in sorted(ref_targets):
    if adopted(ref_targets[market]):
        count += 1
    message = lag(market, ref_targets[market], cand_targets.get(market))
    if message:
        problems.append(message)
fitment = ref.get("fitment")
message = lag("fitment", fitment, cand.get("fitment"))
if message:
    problems.append(message)
if problems:
    print("; ".join(problems))
    sys.exit(1)
print("what %s took from the manifest (%d market target(s)%s) %s serves too" % (ref_label, count, " and the fitment dataset" if adopted(fitment) else "", cand_label))
' "$1" "$2" "$3" "$4"
}

# Before customers are sent to a process, it has to serve what the process they are on serves, or newer: a
# cold one that is behind would show them an older catalogue file, or one CFM has since replaced, until it
# catches up. $1 is the process to check, $2 the one customers are on, $3 `strict` (fail) or `warn` (say so
# and go on), $4 and $5 their names for the messages, $6 the function that prints what the first one has
# written since it booted, for the evidence.
check_catalog_parity() {
	local cand="$1" ref="$2" mode="$3" cand_label="$4" ref_label="$5" reader="$6"
	local ref_doc cand_doc out rc deadline

	if ! ref_doc=$(catalog_status_of "$ref"); then
		info "catalogue release: $ref_label serves no /api/catalog/status — nothing to compare $cand_label with"
		return 0
	fi
	deadline=$(( SECONDS + CATALOG_PARITY_WAIT_S ))
	while :; do
		cand_doc=$(catalog_status_of "$cand" || true)
		rc=0
		out=$(compare_catalog_status "$ref_doc" "$cand_doc" "$ref_label" "$cand_label") || rc=$?
		case "$rc" in
			0) info "catalogue release: $out"; return 0 ;;
			3) info "catalogue release: $out — nothing to compare"; return 0 ;;
		esac
		if (( rc == 2 || SECONDS >= deadline )); then
			break
		fi
		sleep "$CATALOG_PARITY_POLL_S"
		# The process customers are on may take a newer release meanwhile, and the new one has to reach that.
		ref_doc=$(catalog_status_of "$ref" || printf '%s' "$ref_doc")
	done

	if [[ "$mode" == "strict" ]]; then
		err "catalogue release: $out"
	else
		warn "catalogue release: $out"
	fi
	if (( rc != 2 )); then
		printf '    %s had %ss to take it; what it logged about the release manifest:\n' "$cand_label" "$CATALOG_PARITY_WAIT_S" >&2
		"$reader" 2>/dev/null | grep '\[release\]' | tail -6 | sed 's/^/      /' >&2 || true
	fi
	if [[ "$mode" == "strict" ]]; then
		return 1
	fi
	warn "$cand_label gets customers back anyway: it takes the release in the background and CFM reads its status until it has"
	return 0
}

# `prebuild` generates the GraphQL types next to the code it builds, so the scratch tree now holds the types the
# live build was made from. They are gitignored build output, and they go into $APP_DIR so that the checkout holds
# exactly those. This is no longer what the next preflight depends on: it generates the types of its own commit
# before its tests (generate_types_for_tests), because types handed over by the last deploy are those of the
# last commit. Nothing running reads them: the server serves .next.
refresh_generated_types() {
	local rel from to handed=0
	for rel in src/gql src/checkout/graphql/generated; do
		from="$BUILD_DIR/$rel"
		to="$APP_DIR/$rel"
		[[ -d "$from" ]] || continue
		mkdir -p -- "$to"
		cp -a -- "$from/." "$to/" || { err "could not copy the generated types in $rel into $APP_DIR"; return 1; }
		handed=1
	done
	if (( handed == 1 )); then
		info "the GraphQL types this build generated are now in $APP_DIR/src"
	else
		info "this build generated no GraphQL types — nothing to hand over"
	fi
}

flip_to_bridge() {
	step "customers → bridge"
	UPSTREAM_TOUCHED=1
	set_upstream bridge-primary || die "nginx would not switch to the bridge — $PM2_APP was not touched"
	BRIDGE_FROM=$(date +%s)
	# The public path as well (TLS, Host, headers). The next step stops the live process, so this is a
	# hard check: customers must be on the bridge before anything is taken away from them.
	fetch_ok "${PUBLIC_URL}${SMOKE_PATH}" --resolve "${PUBLIC_HOST}:443:${NGINX_LOCAL_IP}" \
		|| die "${PUBLIC_URL}${SMOKE_PATH} through nginx → ${LAST_FETCH_DETAIL:-unreachable} — $PM2_APP was not touched"
}

# How long customers were on the bridge, said when they leave it. The window the deploy is judged by on a busy day: the
# bridge serves them with its own queue and caches while the live process boots and is gated.
customers_back() {
	(( BRIDGE_FROM > 0 )) || return 0
	BRIDGE_WINDOW_S=$(( $(date +%s) - BRIDGE_FROM ))
	BRIDGE_FROM=0
	info "customers are back on $PM2_APP: they were on the bridge for ${BRIDGE_WINDOW_S}s"
}

# Customers back on $PM2_APP before the commit point (LIVE_FULL_SITEMAP=after-handback), once its pages, the sitemap index
# and one shard passed the gate. The bridge stays up and idle: if the rest of the gate fails, customers go onto it again
# while the old build is put back (cover_with_bridge). If nginx will not take them back, nothing is lost: they stay on the
# bridge, which serves the same build, the rest of the gate runs behind it as in the order of PR 164, and the hand-back is
# tried again after the commit point (release_bridge), where a refusal is exit 75 as before.
hand_back() {
	step "customers → $PM2_APP (the bridge stands by until the commit point)"
	UPSTREAM_TOUCHED=1
	if set_upstream canonical-only; then
		HANDED_BACK=1
		customers_back
		return 0
	fi
	warn "nginx would not take customers back to $PM2_APP yet: they stay on the bridge, which serves the same build, while every sitemap shard is read"
	return 0
}

# Every shard the index names and the floor, on the live process. The last part of the rollback gate in the bridge flow: it
# waits for the live process's own catalogue walk (the sitemap warm-up of .env, 902 s on the deploy of PR 164).
gate_live_sitemap() {
	local body started=$SECONDS
	step "gate — every sitemap shard on $PM2_APP, $1"
	GATE_URL="$LOCAL_URL"
	GATE_DIR="$APP_DIR"
	new_tmp; body=$TMP_PATH
	curl -fsS --max-time 25 "$GATE_URL/sitemap.xml" -o "$body" || die "/sitemap.xml did not respond"
	gate_sitemap_full "$body"
	info "sitemap: every shard read on $PM2_APP in $(( SECONDS - started ))s"
}

# --- what customers experience while it happens --------------------------------------------
# One request every PROBE_INTERVAL_S to the address customers go through, from just before the first
# step that could affect them to just after the last one. The result is a count, not a claim.
probe_loop() {
	local url="$1" out="$2" i code
	for ((i = 0; i < PROBE_MAX_ITERATIONS; i++)); do
		code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "$url" 2>/dev/null) || code=000
		printf '%s %s\n' "$(date +%s.%N)" "$code" >>"$out"
		sleep "$PROBE_INTERVAL_S"
	done
}

probe_start() {
	local url="$1"
	new_tmp; PROBE_FILE=$TMP_PATH
	# fd 9 is the deploy lock; a probe that outlived the script must not keep holding it. Its stderr goes
	# nowhere: stopping it kills the request it is in the middle of, and bash reports that as "Terminated".
	( exec 9>&- 2>/dev/null; probe_loop "$url" "$PROBE_FILE" ) &
	PROBE_PID=$!
	info "probing $url every ${PROBE_INTERVAL_S}s"
}

probe_report() {
	[[ -n "$PROBE_PID" ]] || return 0
	pkill -P "$PROBE_PID" 2>/dev/null || true
	kill "$PROBE_PID" 2>/dev/null || true
	wait "$PROBE_PID" 2>/dev/null || true
	PROBE_PID=""
	if [[ ! -s "$PROBE_FILE" ]]; then
		PROBE_SUMMARY="no probe request was recorded"
		return 0
	fi
	PROBE_SUMMARY=$(awk '
		{
			n++
			if ($2 != 200) {
				bad++
				if (!run) { first = $1; run = 1 }
				if ($1 - first > longest) longest = $1 - first
			} else {
				run = 0
			}
		}
		END {
			printf "%d of %d probe requests failed", bad + 0, n
			if (bad > 0) printf ", the longest failing stretch lasted about %.0f s", longest + 0.5
		}' "$PROBE_FILE")
	if [[ "$PROBE_SUMMARY" == "0 of "* ]]; then
		info "customers: $PROBE_SUMMARY"
	else
		warn "customers: $PROBE_SUMMARY"
	fi
}

# --- the flows -----------------------------------------------------------------------------
post_commit_steps() {
	soft "external verification" verify_external
	soft "market state"         check_market_state
	soft "live categories"      check_categories_loaded "$APP_DIR" "$PM2_APP" "$LOCAL_URL" market_log_since_boot
	soft "market language"      check_market_language
	soft "snapshot slimming"    slim_snapshot
	soft "deployment log"       write_deploy_log
	soft "snapshot pruning"     prune
}

run_classic() {
	probe_start "$LOCAL_URL$SMOKE_PATH"
	snapshot
	build
	drop_compile_cache "$APP_DIR/.next"
	write_meta
	carry_image_cache
	start
	index_image_cache
	gate_local
	probe_report
	post_commit_steps
}

run_restart() {
	prepare_scratch
	build_aside
	write_meta_in "$BUILD_DIR"
	drop_compile_cache "$BUILD_DIR/.next"
	NEW_NEXT="$BUILD_DIR/.next"
	probe_start "$LOCAL_URL$SMOKE_PATH"
	swap_in_new_build
	gate_local
	probe_report
	soft "generated GraphQL types" refresh_generated_types
	soft "scratch tree removal" remove_scratch
	post_commit_steps
}

run_bridge() {
	prepare_scratch
	build_aside
	write_meta_in "$BUILD_DIR"
	make_pristine
	start_bridge
	gate_bridge
	check_categories_loaded "$BUILD_DIR" "the bridge" "$BRIDGE_URL" bridge_log_text \
		|| die "the bridge did not read the category list from Saleor — customers were not sent to it"
	check_catalog_parity "$BRIDGE_URL" "$LOCAL_URL" strict "the bridge" "$PM2_APP" bridge_log_text \
		|| die "the bridge does not serve the catalogue release $PM2_APP serves — customers were not sent to it"
	probe_start "http://${PROBE_ADDR}${SMOKE_PATH}"
	flip_to_bridge
	drain_port "${CANONICAL_ADDR##*:}"
	swap_in_new_build
	GATE_URL="$LOCAL_URL"
	GATE_DIR="$APP_DIR"
	if [[ "$LIVE_FULL_SITEMAP" == "behind-bridge" ]]; then
		gate_artifact "the live process on the new build, customers still on the bridge"
		DOWNTIME=$(( $(date +%s) - DOWN_FROM ))
		commit_point
		soft "generated GraphQL types" refresh_generated_types
		# Customers stay on the bridge until the live process serves the catalogue release the bridge serves,
		# for as long as CATALOG_PARITY_WAIT_S allows. After the commit point this can only delay and warn.
		soft "catalogue release on $PM2_APP" check_catalog_parity "$LOCAL_URL" "$BRIDGE_URL" warn "$PM2_APP on the new build" "the bridge" market_log_since_boot
		soft "customers back on $PM2_APP, bridge stopped" release_bridge
	else
		# Of the sitemap, the index and one shard here, as on the bridge: every shard waits for the live process's
		# catalogue walk, and customers do not wait on the bridge for it.
		SITEMAP_GATE="index"
		gate_artifact "the live process on the new build, customers still on the bridge"
		SITEMAP_GATE="full"
		DOWNTIME=$(( $(date +%s) - DOWN_FROM ))
		# Customers stay on the bridge until the live process serves the catalogue release the bridge serves, for as long
		# as CATALOG_PARITY_WAIT_S allows; then they go back anyway, as they did after the commit point before.
		check_catalog_parity "$LOCAL_URL" "$BRIDGE_URL" warn "$PM2_APP on the new build" "the bridge" market_log_since_boot \
			|| warn "the catalogue release of $PM2_APP could not be compared with the bridge's — going on"
		hand_back
		if (( HANDED_BACK == 1 )); then
			gate_live_sitemap "customers back on it, the bridge standing by"
		else
			gate_live_sitemap "customers still on the bridge"
		fi
		commit_point
		HANDED_BACK=0
		soft "generated GraphQL types" refresh_generated_types
		soft "customers back on $PM2_APP, bridge stopped" release_bridge
	fi
	probe_report
	post_commit_steps
}

run_rehearse() {
	prepare_scratch
	build_aside
	write_meta_in "$BUILD_DIR"
	start_bridge
	gate_bridge
	check_categories_loaded "$BUILD_DIR" "the bridge" "$BRIDGE_URL" bridge_log_text \
		|| die "the bridge did not read the category list from Saleor — nothing was switched"
	check_catalog_parity "$BRIDGE_URL" "$LOCAL_URL" strict "the bridge" "$PM2_APP" bridge_log_text \
		|| die "the bridge does not serve the catalogue release $PM2_APP serves — nothing was switched"
	release_bridge
	COMMITTED=1
	step "rehearsal passed"
	info "this commit builds beside the live site, can be moved, and serves from $BRIDGE_URL with the whole gate green"
	info "nothing was switched: $PM2_APP and nginx were not touched"
	if (( BRIDGE_UP == 1 || SCRATCH == 1 )); then
		warn "the rehearsal left $BRIDGE_APP and/or $BUILD_DIR behind: pm2 delete $BRIDGE_APP; sudo rm -rf $BUILD_DIR"
		POST_DEPLOY_FAILED=1
		POST_DEPLOY_FAILED_STEPS+=("rehearsal clean-up")
	else
		info "the bridge and $BUILD_DIR are gone"
	fi
}

print_plan() {
	step "dry run — nothing was changed"
	printf 'Flow: %s — %s\n\n' "$FLOW" "$FLOW_REASON"
	case "$FLOW" in
		classic)
			cat <<-EOF
			Would, in this order:
			  copy secrets from AWS SSM into .env (see "secrets" above; warn-only)
			  pm2 stop $PM2_APP
			  sudo mv -T $APP_DIR/.next $(snapshot_name)
			  pnpm build
			  leave the compile cache (cache/turbopack) out of the build that goes live
			  write $APP_DIR/.next/MAKY_DEPLOY_META
			  $(image_plan)
			  register $PM2_APP afresh from a clean environment (pm2 delete, then pm2 start npm ...), say which variable names it has
			  gate (rollback if it fails):  homepage/PLP/category/PDP + every referenced CSS/JS, on disk and over local HTTP,
			                                an image in every width the shop has ever asked for
			  verify (warn only):           nginx via --resolve, then $PUBLIC_URL
			  slim the snapshot (pages the build never made, the image cache; scripts/ops/slim-next-dir.mjs)
			  append to $DEPLOY_LOG
			  keep the newest $KEEP_SNAPSHOTS snapshots (plus any with a <snapshot>.keep sidecar)
			Customers get 502 from the stop until the start answers: 3 to 4 minutes.
			Up to the gate, any failure restores the snapshot and restarts PM2.
			After the gate, nothing rolls back.
			EOF
			;;
		restart)
			cat <<-EOF
			Would, in this order:
			  copy secrets from AWS SSM into .env (see "secrets" above; warn-only)
			  export HEAD and copy node_modules into $BUILD_DIR; build there (nice $BUILD_NICE) while $PM2_APP keeps serving
			  write $BUILD_DIR/.next/MAKY_DEPLOY_META, leave the compile cache (cache/turbopack) out of the build
			  pm2 stop $PM2_APP                                  <- the gap starts
			  sudo mv -T $APP_DIR/.next $(snapshot_name)
			  mv the finished build into $APP_DIR/.next
			  $(image_plan)
			  register $PM2_APP afresh from a clean environment   <- the gap ends when it answers
			  gate (rollback if it fails):  homepage/PLP/category/PDP + every referenced CSS/JS, on disk and over local HTTP,
			                                an image in every width the shop has ever asked for
			  hand the GraphQL types the build generated to $APP_DIR/src (what the live build was made from)
			  verify (warn only), slim the snapshot (scripts/ops/slim-next-dir.mjs), append to $DEPLOY_LOG, prune snapshots
			A probe request every ${PROBE_INTERVAL_S}s from just before the stop counts what customers saw.
			Before the stop a failure changes nothing; after it, the snapshot goes back and PM2 restarts.
			EOF
			;;
		bridge)
			cat <<-EOF
			Would, in this order:
			  copy secrets from AWS SSM into .env (see "secrets" above; warn-only)
			  export HEAD and copy node_modules into $BUILD_DIR; build there (nice $BUILD_NICE) while $PM2_APP keeps serving
			  write $BUILD_DIR/.next/MAKY_DEPLOY_META, keep a clean copy of the build (without cache/turbopack: next start does not read it)
			  start the bridge ($BRIDGE_APP, port $BRIDGE_PORT, clean environment), say which variable names it has, and run the whole gate on it
			  the bridge, lighter on Saleor than $PM2_APP: $(bridge_plan)
			  read back what the bridge printed at boot (the category list from Saleor, when this build reads it, up to ${CATEGORIES_WAIT_S}s)
			  and check that it serves the catalogue release $PM2_APP serves, from /api/catalog/status (up to ${CATALOG_PARITY_WAIT_S}s)
			  $NGINX_TOOL set bridge-primary                     <- customers move to the bridge
			  wait for the requests $PM2_APP holds to finish, then pm2 stop $PM2_APP
			  sudo mv -T $APP_DIR/.next $(snapshot_name)
			  mv the clean copy into $APP_DIR/.next
			  $(image_plan)
			  register $PM2_APP afresh from a clean environment
			  (pm2 delete, then pm2 start npm ...; the record it had is not reused)
			EOF
			if [[ "$LIVE_FULL_SITEMAP" == "after-handback" ]]; then
				cat <<-EOF
				  run the gate on it, of the sitemap the index and one shard
				  keep customers on the bridge until $PM2_APP serves the bridge's catalogue release (up to ${CATALOG_PARITY_WAIT_S}s, warn only)
				  $NGINX_TOOL set canonical-only                     <- customers move back; the bridge stands by
				  read every sitemap shard and the floor of $MIN_SITEMAP_URLS URLs on $PM2_APP   <- the commit point
				  hand the GraphQL types the build generated to $APP_DIR/src (what the live build was made from)
				  stop the bridge, remove $BUILD_DIR
				EOF
			else
				cat <<-EOF
				  run the whole gate on it, every sitemap shard included   <- the commit point
				  hand the GraphQL types the build generated to $APP_DIR/src (what the live build was made from)
				  keep customers on the bridge until $PM2_APP serves the bridge's catalogue release (up to ${CATALOG_PARITY_WAIT_S}s, warn only)
				  $NGINX_TOOL set canonical-only                     <- customers move back
				  stop the bridge, remove $BUILD_DIR
				EOF
			fi
			cat <<-EOF
			  verify (warn only), slim the snapshot (scripts/ops/slim-next-dir.mjs), append to $DEPLOY_LOG, prune snapshots
			A probe request every ${PROBE_INTERVAL_S}s through nginx counts what customers saw.
			Until nginx points at the bridge a failure changes nothing. After it, a failure restores the snapshot, starts
			$PM2_APP on its old build, and only then moves customers back; customers who are back on $PM2_APP already
			go onto the bridge first. After the commit point nothing rolls back.
			EOF
			;;
		rehearse)
			cat <<-EOF
			Would, in this order:
			  export HEAD and copy node_modules into $BUILD_DIR; build there (nice $BUILD_NICE) while $PM2_APP keeps serving
			  write $BUILD_DIR/.next/MAKY_DEPLOY_META
			  start the bridge ($BRIDGE_APP, port $BRIDGE_PORT, clean environment), say which variable names it has, and run the whole gate on it
			  the bridge, lighter on Saleor than $PM2_APP: $(bridge_plan)
			  read back what the bridge printed at boot and check that it serves the catalogue release $PM2_APP serves
			  stop the bridge, remove $BUILD_DIR
			$PM2_APP, nginx, .env and $DEPLOY_LOG are not touched.
			EOF
			;;
	esac
}

# What becomes of the displaced build's optimised images, for the plan.
image_plan() {
	local images
	images=$(images_in "$APP_DIR/.next/cache/images") || images=0
	if [[ "$CARRY_IMAGE_CACHE" == 1 ]] && (( images > IMAGE_CARRY_MAX )); then
		printf 'leave the optimised images with the snapshot (%s of them now, more than IMAGE_CARRY_MAX=%s): %s starts without them' "$images" "$IMAGE_CARRY_MAX" "$PM2_APP"
	elif [[ "$CARRY_IMAGE_CACHE" == 1 ]]; then
		printf 'move the optimised images of the displaced build into the new one (cache/images, when the same Next made both); once %s is up, wait for it to answer one image (up to %ss, warn only)' "$PM2_APP" "$IMAGE_INDEX_WAIT_S"
	else
		printf 'leave the optimised images with the snapshot (CARRY_IMAGE_CACHE=%s): %s starts without them' "$CARRY_IMAGE_CACHE" "$PM2_APP"
	fi
}

# What the bridge is started with on top of the clean environment, and how much of the sitemap its gate reads, for the plan.
bridge_plan() {
	local overrides
	overrides=$(bridge_env | paste -sd' ' -)
	printf '%s; sitemap gate %s' "${overrides:-nothing over .env}" \
		"$([[ "$BRIDGE_SITEMAP_GATE" == "index" ]] && echo "index and one shard" || echo "every shard"); every shard on $PM2_APP $([[ "$LIVE_FULL_SITEMAP" == "after-handback" ]] && echo "once customers are back on it" || echo "with customers on the bridge")"
}

# --- main ----------------------------------------------------------------------------
main() {
	parse_args "$@"
	trap 'exit 130' INT TERM
	trap on_exit EXIT

	take_lock
	preflight
	sync_secrets
	resolve_flow
	if [[ "$FLOW" != "classic" ]]; then
		preflight_aside
	fi

	if (( DRY_RUN == 1 )); then
		print_plan
		COMMITTED=1
		exit 0
	fi

	info "switching with: $FLOW — $FLOW_REASON"
	"run_$FLOW"

	if [[ "$FLOW" == "rehearse" ]]; then
		exit $(( POST_DEPLOY_FAILED == 1 ? 75 : 0 ))
	fi

	step "done"
	if [[ "$FLOW" == "bridge" ]]; then
		info "deployed ${DEPLOY_SHA:0:7} as BUILD_ID $(cat "$APP_DIR/.next/BUILD_ID") through the bridge — ${PROBE_SUMMARY:-customers not measured}"
	else
		info "deployed ${DEPLOY_SHA:0:7} as BUILD_ID $(cat "$APP_DIR/.next/BUILD_ID") ($FLOW) — downtime ${DOWNTIME}s, ${PROBE_SUMMARY:-customers not measured}"
	fi
	warn "now look at $PUBLIC_URL$SMOKE_PATH in a browser: automated checks cannot see a colourless button (§4.2)"

	if (( POST_DEPLOY_FAILED == 1 )); then
		# "see above" is not a diagnosis. A deploy that ends in 75 has to say which step,
		# by name, on the last line — that is the line a tired human actually reads.
		err "POST_DEPLOY_FAILED:"
		for failed_step in ${POST_DEPLOY_FAILED_STEPS+"${POST_DEPLOY_FAILED_STEPS[@]}"}; do
			err "  - ${failed_step}"
		done
		err "the build is live and verified locally; the steps above did not pass"
		exit 75
	fi
	info "POST_DEPLOY_FAILED: none"
}

if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
	main "$@"
fi
