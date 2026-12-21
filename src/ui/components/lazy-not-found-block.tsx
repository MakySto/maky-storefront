"use client";

import { lazy, type ComponentProps } from "react";

// Only a real 404 needs this component's JS. Keep the error page server-rendered
// including its plain links and GET forms when JavaScript is unavailable.
const Block = lazy(() =>
	import("./not-found-block").then(({ NotFoundBlock }) => ({ default: NotFoundBlock })),
);

// Export an ordinary component across the server/client boundary. Exporting
// the lazy object itself would leave the router with two nested lazy types.
export function LazyNotFoundBlock(props: ComponentProps<typeof Block>) {
	return <Block {...props} />;
}
