export type TokenEntry = {token: string; codePoint: number; source: string; advanceEm: number};
export type TokenMap = {family: string; font: string; glyphs: TokenEntry[]};

export function replaceTokens(text: string, glyphs: readonly Pick<TokenEntry, "token" | "codePoint">[]): string {
	const byToken = new Map(glyphs.map(glyph => [glyph.token, String.fromCodePoint(glyph.codePoint)]));
	return text.replace(/\[\d{3}\]/g, token => byToken.get(token) ?? token);
}
