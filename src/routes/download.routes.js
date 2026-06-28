import { Router } from "express";
import { getInfo } from "../controllers/info.controller.js";
import { getFile } from "../controllers/file.controller.js";

const router = Router();

// POST /api/download        → video metadata + available formats
router.post("/download", getInfo);

// GET  /api/download/file   → stream the chosen format to the browser
router.get("/download/file", getFile);

export default router;
