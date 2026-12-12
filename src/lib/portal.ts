// `{@attach portal}`: move an overlay to <body>, out of the scroll areas. Their mask makes a
// stacking context, so a fixed dialog inside one would paint under the staff tab bar (and fade).
export function portal(node: HTMLElement): () => void {
	document.body.appendChild(node);
	return () => node.remove();
}
