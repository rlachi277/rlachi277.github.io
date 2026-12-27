import { $, d$n } from '../query';

export async function setup() {
	$("#code").on("input", generate);
}

const grid = $("#center").list[0];

const code = "zyxwvutsrqponmlkjihgfedcba., ____?_____________ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split('').reduce(
	(acc: Record<string, number>, cur: string, idx: number) => {
		if (cur == '_') return acc;
		acc[cur] = idx;
		return acc;
	}, {}
);

let oldcodes: number[] = [];
let olddeck: number[] = [];
function generate() {
	const input = (d$n("code") as HTMLInputElement).value;
	const codes: number[] = [];
	for (const e of input) {
		if (e === '\n') continue;
		const cur = code[e];
		if (cur === undefined) break;
		codes.push(cur);
	}
	let common = 0;
	for (let i=0; i<oldcodes.length && i<codes.length; i++) {
		if (oldcodes[i] !== codes[i]) break;
		common++;
	}

	$(`.cell:nth-child(n+${3*common+1})`).remove();

	let deck = [70, 16, 0, 74, 30, 13, 49, 12, 78, 60, 56, 45, 11, 67, 2, 62, 51, 79, 40, 72, 65, 47, 8, 44, 35, 43, 32, 14, 73, 15, 19, 26, 46, 28, 1, 17, 38, 21, 25, 53, 29, 81, 23, 57, 18, 24, 69, 75, 55, 48, 42, 59, 82, 64, 66, 22, 6, 9, 71, 61, 31, 58, 7, 52, 37, 39, 3, 68, 5, 54, 4, 20, 10, 41, 50, 80, 36, 76, 63, 34, 27, 77, 33];

	let curr = 2 * Math.floor(common / 26), curc = Math.floor(1.5 * (common % 26));
	let inv = (common % 2 == 1);
	if (codes.length == oldcodes.length + 1 && common == oldcodes.length && olddeck.length == 83) {
		deck = olddeck;
	} else {
		for (let i=0; i<common; i++) {
			deck.splice(codes[i], 0, (deck.pop() as number));
			const newdeck = [];
			for (let j=0; j<83; j++) {
				if (j % 2 == 0) {
					newdeck.push(deck[41 + j/2]);
				} else {
					newdeck.push(deck[(j-1)/2]);
				}
			}
			deck = newdeck;
		}
	}
	for (let i=common; i<codes.length; i++) {
		const e = deck[codes[i]];

		const upper = Math.floor(e / 25);
		const middle = Math.floor((e % 25) / 5);
		const lower = e % 5;
		if (inv) {
			setCode(curr + 1, curc + 1, upper);
			setCode(curr + 1, curc, middle);
			setCode(curr, curc + 1, lower);
		} else {
			setCode(curr, curc, upper);
			setCode(curr, curc + 1, middle);
			setCode(curr + 1, curc, lower);
		}
		curc += 1+(inv?1:0);
		inv = !inv;
		if (!inv && curc+2 >= 39) {
			curc = 0;
			curr += 2;
		}

		if (i === codes.length - 1) {
			for (let j=0; j<83; j++) {
				$(`#first td:nth-child(${j+1})`).text(deck[j].toString());
			}
			$(".selected").removeClass("selected");
			$(".inserted").removeClass("inserted");
			$(`thead td[data-code="${codes[i]}"]`).addClass("selected");
			$(`#first td:nth-child(${codes[i]+1})`).addClass("selected");
			$(`#second td:nth-child(${codes[i]+1})`).addClass("inserted");
		}

		deck.splice(codes[i], 0, (deck.pop() as number));
		if (i === codes.length - 1) {
			for (let j=0; j<83; j++) {
				$(`#second td:nth-child(${j+1})`).text(deck[j].toString());
			}
		}
		const newdeck = [];
		for (let j=0; j<83; j++) {
			if (j % 2 === 0) {
				newdeck.push(deck[41 + j/2]);
			} else {
				newdeck.push(deck[(j-1)/2]);
			}
		}
		deck = newdeck;
		if (i === codes.length - 1) {
			for (let j=0; j<83; j++) {
				$(`#third td:nth-child(${j+1})`).text(deck[j].toString());
			}
		}
	}
	oldcodes = codes;
	olddeck = deck;
}

function setCode(row: number, col: number, code: number) {
	let cell = $(`[data-row="${row}"][data-col="${col}"]`, grid).list[0];
	if (cell === undefined) {
		cell = document.createElement("div");
		cell.classList.add("cell");
		cell.setAttribute("style", `grid-row: ${row+1}; grid-column: ${col+1};`);
		cell.setAttribute("data-row", row.toString());
		cell.setAttribute("data-col", col.toString());
		if (row % 2 == 1) cell.classList.add("oddrow");
		grid.append(cell);
	}
	cell.setAttribute("data-code", code.toString());
}
