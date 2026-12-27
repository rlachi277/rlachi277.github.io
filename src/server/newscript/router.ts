import express from "express";
import { cache } from "../cache.js";

const router = express.Router();
export default router;

router.use(cache(31536000));

router.get(['/', '/index.html'], (_, res) => {
	res.render("newscript/index");
});

router.get('/index64.html', (_, res) => {
	res.render("newscript/index64");
});

router.get('/indexnew.html', (_, res) => {
	res.render("newscript/indexnew");
});

router.get('/indexai.html', (_, res) => {
	res.render("newscript/indexai");
});

router.get('/indexmash.html', (_, res) => {
	res.render("newscript/indexmash");
});

router.get('/indexeyes.html', (_, res) => {
	res.render("newscript/indexeyes");
});