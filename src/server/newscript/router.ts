import express from "express";
import { role } from "../auth.js";
import { cache } from "../cache.js";

const router = express.Router();
export default router;

router.use(cache(31536000));

router.get(['/', '/index.html'], role("admin", true), (_, res) => {
	res.render("newscript/index");
});

router.get('/indexold.html', (_, res) => {
	res.render("newscript/indexold");
});

router.get('/indexf.html', (_, res) => {
	res.render("newscript/indexf");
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