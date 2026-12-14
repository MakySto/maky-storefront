/**
 * When the phone's bottom buy bar is on screen.
 *
 * The bar repeats the main buy button for a shopper who has scrolled past it. It used to appear after the page had
 * scrolled 500 px, whether or not the main button was still in view, so on a snow chain the same "Vybrať rozmer" stood
 * three times at once (the fit box, the main button and the bar). Now the bar follows the main button itself: it is
 * there only once that button has gone off the top of the screen, and not while the button is in view or still below it.
 */

/** The main buy button, which the bar repeats. */
export const MAIN_BUY_BUTTON_SELECTOR = '[data-testid="buy-button"]';

/**
 * @param mainButtonBottom the bottom edge of the main buy button relative to the viewport top (`getBoundingClientRect().bottom`),
 * or null when the button is not on the page (a quote-only product, a page still mounting).
 */
export function stickyBarShouldShow(mainButtonBottom: number | null): boolean {
	return mainButtonBottom !== null && mainButtonBottom <= 0;
}
