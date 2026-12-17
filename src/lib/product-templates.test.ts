import { describe, expect, it } from "vitest";
import { type ProductContentBlock } from "./editorjs";
import {
	descriptionSections,
	GENERIC_FACTS,
	groupParameters,
	hasOwnPictures,
	isTailSection,
	layoutFor,
	liftSections,
	PRODUCT_TEMPLATES,
	sectionKindOfHtml,
	sheetFacts,
	splitDescriptionTitle,
	TEMPERATURE_RANGE_REF,
	templateFor,
	templateIdForCategory,
	withoutSheetRepeats,
	type PageSections,
	type ParameterRow,
} from "./product-templates";

const attr = (key: string) => `cfm:attribute:${key}`;
const row = (key: string, label = key, values = ["x"]): ParameterRow => ({ ref: attr(key), label, values });

describe("templateFor", () => {
	it("answers the template a description names", () => {
		expect(templateFor("autochladnicka").id).toBe("autochladnicka");
	});

	it("answers the roof-rack template by its ASCII id, and no other spelling of it", () => {
		expect(templateFor("stresny-nosic").id).toBe("stresny-nosic");
		for (const name of ["strešný-nosič", "stresny_nosic", "Stresny-nosic", "stresny-nosic "]) {
			expect(templateFor(name).id, name).toBe("generic");
		}
	});

	it("answers the generic template for no name and for a name it does not know", () => {
		for (const name of [
			null,
			undefined,
			"",
			"strešný-nosič",
			"Autochladnicka",
			"constructor",
			"__proto__",
			"toString",
		]) {
			expect(templateFor(name).id, String(name)).toBe("generic");
		}
		// Generic is the page as it has always been: nothing lifted, no groups, the generic facts.
		const generic = templateFor("nope");
		expect(generic.lift).toEqual([]);
		expect(generic.groups).toEqual([]);
		expect(generic.facts).toBe(GENERIC_FACTS);
		expect(generic.factsFromSheet).toBe(false);
	});

	it("registers each template under its own id", () => {
		for (const [id, template] of Object.entries(PRODUCT_TEMPLATES)) expect(template.id).toBe(id);
	});

	it("knows the bike carrier by the name CFM writes, and sets a pictured description as sections", () => {
		const carrier = templateFor("nosic-bicyklov");
		expect(carrier.id).toBe("nosic-bicyklov");
		// The sheet, the kind and the manual stand in places of their own; the key facts stay in the text,
		// where the producer wrote them, because a lifted block that the band does not use is gone.
		expect(carrier.lift).toEqual(["specs", "kind", "documents"]);
		expect(carrier.groups).toEqual([]);
		expect(carrier.factsFromSheet).toBe(false);
		const pictured = [{ html: "<h3>Titel</h3>" }, { html: '<figure><img src="x"></figure>' }];
		expect(layoutFor(carrier, pictured).sections).toBe(true);
		// Without a picture of its own the description stays one card, as an approved page does.
		expect(layoutFor(carrier, [{ html: "<p>text</p>" }]).sections).toBeUndefined();
		// It reads no warranty: only the fridges do.
		expect(carrier.warrantyRef).toBeUndefined();
	});

	it("draws a bike carrier's description lifted and in order: the sheet and the manual out, the facts stay", () => {
		const blocks: ProductContentBlock[] = [
			{ html: "<p>lead</p>" },
			{
				html: '<ul class="maky-tiles">t</ul>',
				section: "facts",
				facts: [{ label: "Nosnosť", value: "60 kg" }],
			},
			{
				html: "<div>sheet</div>",
				section: "specs",
				title: "Technické parametre",
				body: "<dl>s</dl>",
				facts: [],
			},
			{ html: "<section>manual</section>", section: "documents", title: "Návod", body: "<ul>d</ul>" },
		];
		const sections = liftSections(blocks, templateFor("nosic-bicyklov"));
		expect(sections.specs?.body).toBe("<dl>s</dl>");
		expect(sections.documents?.body).toBe("<ul>d</ul>");
		expect(sections.facts).toBeNull();
		expect(sections.description).toEqual(["<p>lead</p>", '<ul class="maky-tiles">t</ul>']);
	});
});

describe("the warranty a template reads", () => {
	// The owner confirmed three years for the PRO-USER car fridges (2026-10-05) and for nothing else, so
	// the line under the buy button reads a product's own warranty only where a template says to.
	it("is the fridge's warranty attribute, and no other template reads one", () => {
		expect(templateFor("autochladnicka").warrantyRef).toBe(attr("warranty_years"));
		expect(templateFor("stresny-nosic").warrantyRef).toBeUndefined();
		expect(templateFor(null).warrantyRef).toBeUndefined();
		expect(templateFor("nope").warrantyRef).toBeUndefined();
		expect(
			Object.values(PRODUCT_TEMPLATES)
				.filter((template) => template.warrantyRef !== undefined)
				.map((template) => template.id),
		).toEqual(["autochladnicka"]);
	});

	it("is an attribute the template also groups, so the table and the line cannot disagree", () => {
		const fridge = templateFor("autochladnicka");
		expect(fridge.groups.flatMap((group) => group.refs)).toContain(fridge.warrantyRef);
	});
});

describe("liftSections", () => {
	const blocks: ProductContentBlock[] = [
		{ html: "<p>lead</p>" },
		{ html: "<section>benefits</section>" },
		{ html: "<div>comparison</div>", section: "comparison" },
		{
			html: "<section>documents</section>",
			section: "documents",
			title: "Na stiahnutie",
			body: "<ul>d</ul>",
		},
		{ html: "<p>after</p>" },
	];

	it("lifts nothing on the generic page: every block stays, in order, as before", () => {
		const sections = liftSections(blocks, templateFor(null));
		expect(sections.description).toEqual(blocks.map((block) => block.html));
		expect(sections.comparison).toBeNull();
		expect(sections.documents).toBeNull();
		expect(sections.specs).toBeNull();
	});

	it("lifts the comparison and the documents of a template that names them", () => {
		const sections = liftSections(blocks, templateFor("autochladnicka"));
		expect(sections.description).toEqual(["<p>lead</p>", "<section>benefits</section>", "<p>after</p>"]);
		expect(sections.comparison).toBe("<div>comparison</div>");
		expect(sections.documents).toEqual({ title: "Na stiahnutie", body: "<ul>d</ul>" });
	});

	it("lifts only the first of a kind; a second one stays in the description", () => {
		const second: ProductContentBlock = { html: "<div>second table</div>", section: "comparison" };
		const sections = liftSections([...blocks, second], templateFor("autochladnicka"));
		expect(sections.comparison).toBe("<div>comparison</div>");
		expect(sections.description.at(-1)).toBe("<div>second table</div>");
	});

	it("never loses a block: lifted and kept together are every block", () => {
		const sections = liftSections(blocks, templateFor("autochladnicka"));
		const lifted = [sections.comparison, sections.documents ? blocks[3].html : null].filter(Boolean);
		expect(sections.description.length + lifted.length).toBe(blocks.length);
	});

	it("keeps a block that names no section where it was", () => {
		const sections = liftSections([{ html: "<p>only</p>" }], templateFor("autochladnicka"));
		expect(sections).toEqual({
			description: ["<p>only</p>"],
			comparison: null,
			documents: null,
			specs: null,
			kind: null,
			facts: null,
		});
	});

	it("lifts the kind of product and the key facts for a template that names them, and keeps them otherwise", () => {
		const blocks: ProductContentBlock[] = [
			{ html: "<p>Kôš</p>", section: "kind", body: "Kompletný kôš" },
			{
				html: "<ul>tiles</ul>",
				section: "facts",
				facts: [{ label: "Rozmery", value: "420 cm", icon: "ruler" }],
			},
			{ html: "<p>Úvod</p>" },
		];
		const lifted = liftSections(blocks, templateFor("stresny-nosic"));
		expect(lifted.kind).toBe("Kompletný kôš");
		expect(lifted.facts).toEqual([{ label: "Rozmery", value: "420 cm", icon: "ruler" }]);
		expect(lifted.description).toEqual(["<p>Úvod</p>"]);
		const kept = liftSections(blocks, templateFor("autochladnicka"));
		expect(kept.kind).toBeNull();
		expect(kept.description).toEqual(["<p>Kôš</p>", "<ul>tiles</ul>", "<p>Úvod</p>"]);
		// The facts the producer wrote are the band; the sheet only stands in for them.
		expect(sheetFacts(lifted, templateFor("stresny-nosic"))).toEqual(lifted.facts);
	});
});

describe("the roof-rack template", () => {
	const sheet: ProductContentBlock = {
		html: '<section class="maky-blk not-prose"><h3 class="maky-h">Technické parametre</h3>sheet</section>',
		section: "specs",
		title: "Technické parametre",
		body: "<div>sheet</div>",
		facts: [
			{ label: "Nosnosť", value: "do 75 kg (zostavy)" },
			{ label: "Dĺžka priečnikov", value: "127 cm" },
			{ label: "Nosnosť pre vozidlo", value: "do 60 kg (tejto konfigurácie pre vaše vozidlo)" },
			{
				label: "Poznámka",
				value: "Hodnota, ktorá je dlhšia než jedna veta v tabuľke parametrov, a ešte dlhšia",
			},
			{ label: "Materiál priečnikov", value: "Hliník" },
			{ label: "Profil", value: "Aerodynamický" },
			{ label: "Farba", value: "Strieborná" },
		],
	};
	const blocks: ProductContentBlock[] = [
		{ html: "<p>lead</p>" },
		{ html: "<section>box</section>" },
		sheet,
		{ html: "<p>usage</p>" },
		{ html: "<aside>warning</aside>" },
	];
	const rack = templateFor("stresny-nosic");

	it("takes the parameter sheet out of the description and keeps every other block, in order", () => {
		const sections = liftSections(blocks, rack);
		expect(sections.specs).toEqual({
			title: "Technické parametre",
			body: "<div>sheet</div>",
			facts: sheet.facts,
		});
		expect(sections.description).toEqual([
			"<p>lead</p>",
			"<section>box</section>",
			"<p>usage</p>",
			"<aside>warning</aside>",
		]);
		expect(sections.comparison).toBeNull();
		expect(sections.documents).toBeNull();
	});

	it("lifts only the first sheet; a second one stays in the description", () => {
		const second: ProductContentBlock = { ...sheet, html: "<section>second sheet</section>" };
		const sections = liftSections([...blocks, second], rack);
		expect(sections.description.at(-1)).toBe("<section>second sheet</section>");
	});

	it("is the only template that lifts a sheet: on another page it stays where CFM wrote it", () => {
		for (const name of [null, "autochladnicka"]) {
			const sections = liftSections(blocks, templateFor(name));
			expect(sections.specs, String(name)).toBeNull();
			expect(sections.description, String(name)).toContain(sheet.html);
		}
	});

	it("draws no lifted card from a block that has no title: the page names it itself", () => {
		const sections = liftSections([{ ...sheet, title: null }], rack);
		expect(sections.specs?.title).toBeNull();
	});

	describe("the key facts", () => {
		const sections = (specs: PageSections["specs"]): PageSections => ({
			description: [],
			comparison: null,
			documents: null,
			specs,
			kind: null,
			facts: null,
		});

		it("are the sheet's rows in the order CFM wrote them, as written", () => {
			const facts = sheetFacts(liftSections(blocks, rack), rack);
			expect(facts.map((f) => [f.label, f.value])).toEqual([
				["Nosnosť", "do 75 kg (zostavy)"],
				["Dĺžka priečnikov", "127 cm"],
				["Nosnosť pre vozidlo", "do 60 kg (tejto konfigurácie pre vaše vozidlo)"],
				["Materiál priečnikov", "Hliník"],
				["Profil", "Aerodynamický"],
				["Farba", "Strieborná"],
			]);
		});

		it("keep a figure with its qualifier, leave out a row whose value reads as a sentence, never reword one", () => {
			const facts = sheetFacts(liftSections(blocks, rack), rack);
			expect(facts.map((f) => f.label)).toContain("Nosnosť pre vozidlo");
			expect(facts.map((f) => f.label)).not.toContain("Poznámka");
			const written = new Map(sheet.facts?.map((f) => [f.label, f.value]));
			for (const f of facts) expect(f.value).toBe(written.get(f.label));
		});

		it("are none for a template that does not take them from the sheet", () => {
			const lifted = sections({ title: null, body: "x", facts: sheet.facts ?? [] });
			expect(sheetFacts(lifted, templateFor("autochladnicka"))).toEqual([]);
			expect(sheetFacts(lifted, templateFor(null))).toEqual([]);
		});

		it("are none without a sheet", () => {
			expect(sheetFacts(null, rack)).toEqual([]);
			expect(sheetFacts(sections(null), rack)).toEqual([]);
		});
	});
});

describe("groupParameters", () => {
	const fridge = templateFor("autochladnicka");
	const rows = [
		row("volume"),
		row("cooling_system"),
		row("noise_level"),
		row("rated_power"),
		row("dc_power_input"),
		row("package_weight"),
		row("bluetooth_app_control"),
		row("manufacturer"),
	];

	it("puts each row in its group, in the order the template lists the groups and the group's rows", () => {
		const groups = groupParameters(fridge, rows);
		expect(groups?.map((group) => group.id)).toEqual([
			"cooling",
			"power",
			"dimensions",
			"equipment",
			"other",
		]);
		expect(groups?.[0].rows.map((r) => r.ref)).toEqual([
			attr("volume"),
			attr("cooling_system"),
			attr("noise_level"),
		]);
		expect(groups?.[1].rows.map((r) => r.ref)).toEqual([attr("dc_power_input"), attr("rated_power")]);
	});

	it("leaves no row out: what no group names goes to `other`, in the order it came", () => {
		const groups = groupParameters(fridge, [...rows, row("zebra"), row("alpha")]) ?? [];
		expect(groups.at(-1)?.id).toBe("other");
		expect(groups.at(-1)?.rows.map((r) => r.ref)).toEqual([
			attr("manufacturer"),
			attr("zebra"),
			attr("alpha"),
		]);
		const all = groups.flatMap((group) => group.rows.map((r) => r.ref));
		expect(all.sort()).toEqual([...rows.map((r) => r.ref), attr("zebra"), attr("alpha")].sort());
	});

	it("has no empty group", () => {
		const groups = groupParameters(fridge, [row("volume"), row("cooling_system"), row("noise_level")]) ?? [];
		expect(groups.map((group) => group.id)).toEqual(["cooling"]);
	});

	it("keeps the flat list when the template has no groups or knows fewer than three of the rows", () => {
		expect(groupParameters(templateFor(null), rows)).toBeNull();
		expect(
			groupParameters(fridge, [row("volume"), row("cooling_system"), row("max_load"), row("foldable")]),
		).toBeNull();
		expect(groupParameters(fridge, [])).toBeNull();
	});

	it("places the derived temperature range by its own reference", () => {
		const range: ParameterRow = {
			ref: TEMPERATURE_RANGE_REF,
			label: "Rozsah teplôt",
			values: ["−20 °C až +20 °C"],
		};
		const groups = groupParameters(fridge, [row("volume"), range, row("noise_level")]) ?? [];
		expect(groups[0].rows.map((r) => r.ref)).toEqual([
			attr("volume"),
			TEMPERATURE_RANGE_REF,
			attr("noise_level"),
		]);
	});

	it("places a row once, even when a template names its reference in two groups", () => {
		const twice = {
			...fridge,
			groups: [
				{ id: "cooling" as const, refs: [attr("volume"), attr("noise_level")] },
				{ id: "power" as const, refs: [attr("volume"), attr("rated_power")] },
			],
		};
		const groups =
			groupParameters(twice, [row("volume"), row("noise_level"), row("rated_power"), row("zz")]) ?? [];
		expect(groups.map((group) => [group.id, group.rows.map((r) => r.ref)])).toEqual([
			["cooling", [attr("volume"), attr("noise_level")]],
			["power", [attr("rated_power")]],
			["other", [attr("zz")]],
		]);
	});
});

describe("layoutFor", () => {
	const pictured: ProductContentBlock[] = [
		{ html: "<h3>Úvod</h3>" },
		{ html: "<figure><img src='/a.jpg'></figure>" },
	];
	const plain: ProductContentBlock[] = [{ html: "<p>Úvod</p>" }];

	it("sets a roof-rack description with pictures of its own as sections and keeps its documents in them", () => {
		const laid = layoutFor(templateFor("stresny-nosic"), pictured);
		expect(laid.sections).toBe(true);
		expect(laid.lift).toEqual(["specs", "kind", "facts"]);
		expect(hasOwnPictures(pictured)).toBe(true);
	});

	it("leaves a roof-rack description without pictures of its own as the one card it was approved as", () => {
		expect(layoutFor(templateFor("stresny-nosic"), plain)).toBe(templateFor("stresny-nosic"));
	});

	it("leaves a template that did not ask for it alone, pictures or not", () => {
		expect(layoutFor(templateFor("autochladnicka"), pictured).sections).toBeUndefined();
		expect(layoutFor(templateFor(null), pictured).sections).toBeUndefined();
	});

	it("uses a plain description's own photos when it has a title and chapters", () => {
		const generic = templateFor(null);
		const chapters = [{ html: "<h2>Nosič lyží</h2>" }, ...plain, { html: "<h2>Montáž</h2>" }];
		expect(layoutFor(generic, chapters)).toBe(generic);
		expect(layoutFor(generic, [...chapters, ...pictured]).sections).toBe(true);
		expect(layoutFor(templateFor("autochladnicka"), [...chapters, ...pictured]).sections).toBeUndefined();
	});
});

describe("descriptionSections", () => {
	it.each([
		["Ako funguje Thule Epos 2 v praxi", "Kedy uchytiť bicykel za rám a kedy za zadné koleso"],
		["Od nasadenia na guľu po uzamknutie bicyklov", "Nosič dostanete zostavený"],
	])("keeps the Epos chapter %s together with the opening subchapter", (chapter, subchapter) => {
		const intro = ["<p>Úvod.</p>", "<p>Druhý odsek.</p>", "<figure></figure>"];
		const benefits =
			'<section class="maky-blk not-prose"><h2 class="maky-h">Prečo si vybrať Epos</h2><ul class="maky-benefits"><li>1</li></ul></section>';
		const first = [`<h2>${chapter}</h2>`, `<h3>${subchapter}</h3>`, "<p>Text.</p>", "<figure></figure>"];
		const second = ["<h3>Montáž</h3>", "<p>Text.</p>"];
		const last = ["<h2>Obsah balenia</h2>", "<ul><li>Nosič</li></ul>"];
		const { title, body } = splitDescriptionTitle([
			"<h2>Thule Epos</h2>",
			...intro,
			benefits,
			...first,
			...second,
			...last,
		]);
		expect(title).toBe("Thule Epos");
		expect(descriptionSections(body)).toEqual([intro, [benefits], first, second, last]);
	});

	it("keeps a plain chapter with a titled first role, while a chapter with text already stands alone", () => {
		const video =
			'<section class="maky-blk not-prose"><h3 class="maky-h">Montáž</h3><div class="maky-video"></div></section>';
		const chapter = "<h2>Použitie</h2>";
		expect(descriptionSections([chapter, video])).toEqual([[chapter, video]]);
		expect(descriptionSections([chapter, "<p>Text.</p>", video])).toEqual([
			[chapter, "<p>Text.</p>"],
			[video],
		]);
	});

	it("starts a section at every heading the producer wrote, and one for what stands before the first", () => {
		const sections = descriptionSections([
			"<p>Lead</p>",
			"<h3>A</h3>",
			"<p>a1</p>",
			"<figure></figure>",
			'<section class="maky-blk not-prose"><h3 class="maky-h">B</h3><ul></ul></section>',
			"<aside class='maky-callout'></aside>",
			"<h3>C</h3>",
		]);
		expect(sections).toEqual([
			["<p>Lead</p>"],
			["<h3>A</h3>", "<p>a1</p>", "<figure></figure>"],
			[
				'<section class="maky-blk not-prose"><h3 class="maky-h">B</h3><ul></ul></section>',
				"<aside class='maky-callout'></aside>",
			],
			["<h3>C</h3>"],
		]);
	});

	it("keeps the steps of a procedure in the card of the section they carry out", () => {
		const steps =
			'<section class="maky-blk not-prose"><h3 class="maky-h">Postup montáže</h3><ol class="maky-steps"><li>1</li></ol></section>';
		const sections = descriptionSections(["<h3>Montáž koša</h3>", "<p>text</p>", steps, "<h3>Doplnky</h3>"]);
		expect(sections).toEqual([["<h3>Montáž koša</h3>", "<p>text</p>", steps], ["<h3>Doplnky</h3>"]]);
		// With nothing before them they are a card of their own, as before.
		expect(descriptionSections([steps])).toEqual([[steps]]);
	});

	it("keeps the benefits of an introduction and the documents of an assembly in their sections too", () => {
		const role = (title: string, list: string) =>
			`<section class="maky-blk not-prose"><h3 class="maky-h">${title}</h3>${list}</section>`;
		const benefits = role("Čo oceníte", '<ul class="maky-benefits"><li>1</li></ul>');
		const docs = role("Návody", '<ul class="maky-docs"><li>1</li></ul>');
		const box = role("V balení", '<ul class="maky-inbox"><li>1</li></ul>');
		expect(
			descriptionSections([
				'<h3 class="maky-sec maky-sec-intro">Úvod</h3>',
				"<p>a</p>",
				benefits,
				"<h3>B</h3>",
				docs,
				box,
			]),
		).toEqual([
			['<h3 class="maky-sec maky-sec-intro">Úvod</h3>', "<p>a</p>", benefits],
			["<h3>B</h3>", docs],
			[box],
		]);
	});

	it("knows the kind a section names, and which sections stand in cards of their own", () => {
		expect(sectionKindOfHtml(['<h3 class="maky-sec maky-sec-usage">Využitie</h3>', "<p>a</p>"])).toBe(
			"usage",
		);
		expect(sectionKindOfHtml(["<h3>Bez druhu</h3>"])).toBeNull();
		expect(isTailSection(['<h3 class="maky-sec maky-sec-closing">Záver</h3>'])).toBe(true);
		expect(isTailSection(['<section class="maky-blk"><div class="maky-faq"></div></section>'])).toBe(true);
		expect(isTailSection(["<h3>Montáž</h3>"])).toBe(false);
	});

	it("drops and reorders nothing", () => {
		const blocks = ["<h3>A</h3>", "<p>1</p>", "<h3>B</h3>", "<p>2</p>"];
		expect(descriptionSections(blocks).flat()).toEqual(blocks);
		expect(descriptionSections([])).toEqual([]);
	});
});

describe("templateIdForCategory", () => {
	it("sets the Kargo category as a roof-rack set when its description names no template", () => {
		const id = templateIdForCategory(btoa("Category:34"));
		expect(id).toBe("stresny-nosic");
		expect(templateFor(id).sectionsWhenPictured).toBe(true);
		// A foreign Kargo description is plain EditorJS: pictures of its own are enough to lay it out as sections.
		const plain = [{ html: "<h3>Titel</h3>" }, { html: '<figure><img src="x"></figure>' }];
		expect(layoutFor(templateFor(id), plain).sections).toBe(true);
	});

	it("says nothing for any other category", () => {
		expect(templateIdForCategory(btoa("Category:5"))).toBeNull();
		expect(templateIdForCategory(null)).toBeNull();
		expect(templateIdForCategory(undefined)).toBeNull();
	});
});

describe("withoutSheetRepeats", () => {
	const sheet = [
		{ label: "Rozmery koša", value: "420 × 180 × 7 cm" },
		{ label: "Materiál koša", value: "eloxovaný hliník" },
	];
	const rows = [
		{ label: "Materiál", values: ["eloxovaný hliník"] },
		{ label: "Farba", values: ["strieborná"] },
	];

	it("drops the attribute rows whose value the sheet already says, and the outer dimensions with them", () => {
		const out = withoutSheetRepeats(rows, "420\u00a0×\u00a0180 × 7 cm", sheet);
		expect(out.rows.map((r) => r.label)).toEqual(["Farba"]);
		expect(out.outerDimensions).toBeNull();
	});

	it("keeps a row whose value the sheet does not carry, and dimensions that differ", () => {
		const out = withoutSheetRepeats(rows, "180 × 135 × 7 cm", [
			{ label: "Rozmery koša", value: "420 × 180 × 7 cm" },
		]);
		expect(out.rows).toHaveLength(2);
		expect(out.outerDimensions).toBe("180 × 135 × 7 cm");
	});

	it("matches the same figures in any language and spelling of the sign", () => {
		const out = withoutSheetRepeats(
			[{ label: "Material", values: ["Eloxiertes Aluminium"] }],
			"420x180x7 cm",
			[
				{ label: "Maße", value: "420 × 180 × 7 cm" },
				{ label: "Material des Korbs", value: "eloxiertes Aluminium" },
			],
		);
		expect(out.rows).toEqual([]);
		expect(out.outerDimensions).toBeNull();
	});

	it("drops a row the sheet names, whatever way its value is written: one row said twice", () => {
		const out = withoutSheetRepeats(
			[
				{ label: "Počet bicyklov", values: ["3"] },
				{ label: "Skladací", values: ["Áno"] },
				{ label: "Výrobca", values: ["Pro-USER"] },
			],
			null,
			[
				{ label: "Počet bicyklov", value: "3 (+1 s rozšírením TK91749)" },
				{ label: "Skladací", value: "áno" },
			],
		);
		expect(out.rows.map((r) => r.label)).toEqual(["Výrobca"]);
	});

	it("compares names without case, spacing or a closing colon, and only on the page's own sheet", () => {
		const row = (label: string) => [{ label, values: ["x"] }];
		const sheetOf = (label: string) => [{ label, value: "y" }];
		expect(withoutSheetRepeats(row("Počet  bicyklov:"), null, sheetOf("počet bicyklov")).rows).toEqual([]);
		expect(withoutSheetRepeats(row("Počet\u00a0bicyklov"), null, sheetOf("Počet bicyklov ")).rows).toEqual(
			[],
		);
		// Another name is another row, however alike.
		expect(
			withoutSheetRepeats(row("Počet bicyklov"), null, sheetOf("Počet bicyklov na streche")).rows,
		).toHaveLength(1);
		// A row with no name is never matched by name.
		expect(withoutSheetRepeats([{ values: ["x"] }], null, sheetOf("")).rows).toHaveLength(1);
	});

	it("drops nothing when the page has no sheet", () => {
		for (const none of [null, undefined, []]) {
			const out = withoutSheetRepeats(rows, "1 × 2 × 3 cm", none);
			expect(out.rows).toHaveLength(2);
			expect(out.outerDimensions).toBe("1 × 2 × 3 cm");
		}
	});
});

describe("splitDescriptionTitle", () => {
	it("takes the first block for the title when it is a heading of the second level, and leaves the rest as the text", () => {
		expect(
			splitDescriptionTitle([
				"<h2>Snehové reťaze na diskoch R14 až R19</h2>",
				"<p>Úvod.</p>",
				"<h2>Ďalší</h2>",
			]),
		).toEqual({
			title: "Snehové reťaze na diskoch R14 až R19",
			body: ["<p>Úvod.</p>", "<h2>Ďalší</h2>"],
		});
	});

	it("keeps the inline markup of the title: the producer's text is already sanitised", () => {
		expect(splitDescriptionTitle(["<h2>16&nbsp;mm <strong>reťaze</strong></h2>", "<p>x</p>"]).title).toBe(
			"16&nbsp;mm <strong>reťaze</strong>",
		);
	});

	it("has no title when the first block is anything else: a heading of another level, a paragraph, a role", () => {
		for (const first of [
			"<h3>Nadpis</h3>",
			"<h1>Nadpis</h1>",
			"<p>Úvod.</p>",
			'<h3 class="maky-sec maky-sec-intro">x</h3>',
		]) {
			const blocks = [first, "<p>x</p>"];
			expect(splitDescriptionTitle(blocks)).toEqual({ title: null, body: blocks });
		}
	});

	it("never takes a heading further down for the title", () => {
		const blocks = ["<p>Úvod.</p>", "<h2>Nadpis</h2>"];
		expect(splitDescriptionTitle(blocks)).toEqual({ title: null, body: blocks });
	});

	it("has no title for an empty heading, and none for no description at all", () => {
		expect(splitDescriptionTitle(["<h2> </h2>", "<p>x</p>"]).title).toBeNull();
		expect(splitDescriptionTitle(null)).toEqual({ title: null, body: [] });
		expect(splitDescriptionTitle(undefined)).toEqual({ title: null, body: [] });
		expect(splitDescriptionTitle([])).toEqual({ title: null, body: [] });
	});
});
