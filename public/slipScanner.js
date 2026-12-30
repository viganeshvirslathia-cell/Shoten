/**
 * slipScanner.js
 * Standalone OCR + slip parsing + stock matching module for plain <script> or PWA setups.
 * Exposes: window.SlipScanner = { scanSlip, parseSlipLine, matchStockItem, normalizeName }
 */
(function (global) {
  "use strict";

  const UNIT_ALIASES = [
    { canonical: "wheat flour", aliases: ["atta", "aata", "wheet flaur", "wheat flaur", "flour"] },
    { canonical: "rice", aliases: ["chawal", "basmati", "rice"] },
    { canonical: "sugar", aliases: ["chini", "cheeni"] },
    { canonical: "oil", aliases: ["tel", "cooking oil", "sunflower oil", "mustard oil"] },
    { canonical: "milk", aliases: ["doodh"] },
    { canonical: "tea", aliases: ["chai", "tea leaves"] },
    { canonical: "dal", aliases: ["lentils", "toor dal", "moong dal", "chana dal"] },
  ];

  /**
   * Normalizes text for stock comparisons.
   */
  function normalizeName(text) {
    if (!text) return "";
    return String(text)
      .toLowerCase()
      .replace(/\b\d+(?:\.\d+)?\s*(?:kg|g|mg|l|ml|pcs?|dz|bags?|boxes?|packs?|units?|ctns?)\b/gi, " ")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  /**
   * Maps common regional/handwriting aliases to a canonical item name.
   */
  function canonicalizeName(normalized) {
    if (!normalized) return "";
    for (const entry of UNIT_ALIASES) {
      if (entry.canonical === normalized) return entry.canonical;
      for (const alias of entry.aliases) {
        if (normalized === alias || normalized.includes(alias)) {
          return entry.canonical;
        }
      }
    }
    return normalized;
  }

  /**
   * Simple Levenshtein similarity (0..1) for typo tolerance.
   */
  function similarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const m = a.length;
    const n = b.length;
    const dp = Array.from({ length: m + 1 }, (_, i) => [i]);
    for (let j = 1; j <= n; j++) dp[0][j] = j;

    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(
          dp[i - 1][j] + 1,
          dp[i][j - 1] + 1,
          dp[i - 1][j - 1] + cost
        );
      }
    }
    return 1 - dp[m][n] / Math.max(m, n);
  }

  /**
   * Preprocesses an Image/Blob/Canvas on an offscreen canvas to boost contrast
   * and trim dark outer borders before OCR.
   */
  async function preprocessImage(input) {
    const img = await loadImage(input);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    // Lightly crop 6% margin to reduce dark/patterned background noise around slips
    const cropX = Math.floor(img.width * 0.06);
    const cropY = Math.floor(img.height * 0.06);
    const cropW = Math.max(1, img.width - cropX * 2);
    const cropH = Math.max(1, img.height - cropY * 2);

    // Upscale small images for cleaner OCR
    const scale = cropW < 1000 ? 1.5 : 1;
    canvas.width = Math.round(cropW * scale);
    canvas.height = Math.round(cropH * scale);

    ctx.filter = "grayscale(1) contrast(1.45) brightness(1.08)";
    ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, canvas.width, canvas.height);
    ctx.filter = "none";

    return canvas;
  }

  function loadImage(input) {
    return new Promise((resolve, reject) => {
      if (input instanceof HTMLCanvasElement || input instanceof HTMLImageElement) {
        if (input.complete || input.width) return resolve(input);
      }
      const url = typeof input === "string" ? input : URL.createObjectURL(input);
      const img = new Image();
      img.onload = () => {
        if (typeof input !== "string") URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = (err) => {
        if (typeof input !== "string") URL.revokeObjectURL(url);
        reject(err);
      };
      img.src = url;
    });
  }

  /**
   * Groups OCR word boxes into horizontal lines so multi-word rows aren't split.
   * Expects words in shape: { text, bbox: { x0, y0, x1, y1 }, confidence? }
   */
  function groupWordsIntoLines(words = []) {
    if (!Array.isArray(words) || words.length === 0) return [];

    const cleaned = words
      .map((w) => ({
        text: (w.text || "").trim(),
        x0: w.bbox?.x0 ?? 0,
        y0: w.bbox?.y0 ?? 0,
        x1: w.bbox?.x1 ?? 0,
        y1: w.bbox?.y1 ?? 0,
        confidence: typeof w.confidence === "number" ? w.confidence : 75,
      }))
      .filter((w) => w.text.length > 0);

    cleaned.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);

    const lines = [];
    for (const word of cleaned) {
      const cy = (word.y0 + word.y1) / 2;
      const height = Math.max(10, word.y1 - word.y0);
      const threshold = height * 0.65;

      let target = null;
      for (const line of lines) {
        if (Math.abs(line.cy - cy) <= threshold) {
          target = line;
          break;
        }
      }

      if (!target) {
        target = { cy, words: [] };
        lines.push(target);
      }
      target.words.push(word);
      target.cy =
        target.words.reduce((sum, item) => sum + (item.y0 + item.y1) / 2, 0) /
        target.words.length;
    }

    return lines.map((line) => {
      line.words.sort((a, b) => a.x0 - b.x0);
      const avgConf =
        line.words.reduce((sum, w) => sum + w.confidence, 0) / line.words.length;
      return {
        text: line.words.map((w) => w.text).join(" ").replace(/\s+/g, " ").trim(),
        confidence: Math.round(avgConf),
      };
    });
  }

  /**
   * Filters out OCR garbage/symbol-soup lines and parses into { name, pack, qty, confidence }.
   */
  function parseSlipLine(lineObj) {
    const rawText = typeof lineObj === "string" ? lineObj : lineObj?.text || "";
    const confidence = typeof lineObj === "object" && lineObj?.confidence != null
      ? lineObj.confidence
      : 75;

    const line = rawText.replace(/\s+/g, " ").trim();
    if (!line) return null;

    const letters = (line.match(/[a-zA-Z]/g) || []).length;
    const digits = (line.match(/[0-9]/g) || []).length;
    const symbols = (line.match(/[^a-zA-Z0-9\s.\-–—/|]/g) || []).length;

    // Reject symbol soup, single-character noise, or pure numbers
    if (letters < 2) return null;
    if (symbols > Math.max(1, Math.floor(letters * 0.4))) return null;
    if (digits > letters * 2 && letters < 4) return null;

    const segments = line.split(/\s*[-–—|]\s*/).filter(Boolean);
    const name = (segments[0] || line).replace(/[^a-zA-Z\s]/g, " ").replace(/\s+/g, " ").trim();
    if (name.length < 2) return null;

    const packMatch = line.match(/(\d+(?:\.\d+)?\s*(?:kg|g|mg|l|ml|pcs?|dz))\b/i);
    const qtyMatch =
      segments[2]?.match(/(\d+)/) ||
      line.match(/(\d+)\s*(?:bags?|boxes?|packs?|units?|ctns?|pcs?)\b/i);

    return {
      rawText: line,
      name,
      pack: packMatch ? packMatch[1].toLowerCase().replace(/\s+/g, "") : "",
      qty: qtyMatch ? Number(qtyMatch[1]) : 1,
      confidence,
    };
  }

  /**
   * Matches a parsed line against currentStock (array of strings or { name, id, ... }).
   * Returns: 'matched' | 'needs_review' | 'missing'
   */
  function matchStockItem(item, currentStock = []) {
    const itemNorm = canonicalizeName(normalizeName(item.name));
    let bestMatch = null;
    let bestScore = 0;

    for (const entry of currentStock) {
      const stockName = typeof entry === "string" ? entry : entry?.name || "";
      const stockNorm = canonicalizeName(normalizeName(stockName));
      if (!stockNorm) continue;

      if (stockNorm === itemNorm) {
        bestMatch = entry;
        bestScore = 1;
        break;
      }

      const score = similarity(itemNorm, stockNorm);
      if (score > bestScore) {
        bestScore = score;
        bestMatch = entry;
      }
    }

    if (bestScore >= 0.72) {
      return {
        status: "matched",
        matchedStock: bestMatch,
        score: Number(bestScore.toFixed(2)),
        badgeText: "In stock",
      };
    }

    if (item.confidence < 65 || bestScore >= 0.45) {
      return {
        status: "needs_review",
        matchedStock: bestMatch,
        score: Number(bestScore.toFixed(2)),
        badgeText: "Needs review (low OCR confidence)",
      };
    }

    return {
      status: "missing",
      matchedStock: null,
      score: Number(bestScore.toFixed(2)),
      badgeText: "Not in your stock - please add it",
    };
  }

  /**
   * Default OCR runner: uses global Tesseract if present, or accepts a custom
   * options.ocrRunner(canvas) function.
   */
  async function runOcr(canvas, options = {}) {
    if (typeof options.ocrRunner === "function") {
      return options.ocrRunner(canvas);
    }

    if (global.Tesseract && typeof global.Tesseract.recognize === "function") {
      const res = await global.Tesseract.recognize(canvas, options.lang || "eng");
      const words = res?.data?.words || [];
      if (words.length > 0) {
        return groupWordsIntoLines(words);
      }
      const fallbackLines = (res?.data?.text || "")
        .split(/\r?\n/)
        .map((text) => ({ text, confidence: res?.data?.confidence ?? 60 }));
      return fallbackLines;
    }

    throw new Error(
      "No OCR engine available. Pass options.ocrRunner(canvas) or load Tesseract."
    );
  }

  /**
   * Main entry point called by the dashboard.
   */
  async function scanSlip(imageInput, currentStock = [], options = {}) {
    const processedCanvas = await preprocessImage(imageInput);
    const rawLines = await runOcr(processedCanvas, options);

    // Guard against runaway phantom rows on noisy scans
    const maxItems = options.maxItems || 40;

    const items = rawLines
      .map(parseSlipLine)
      .filter(Boolean)
      .slice(0, maxItems)
      .map((item) => ({
        ...item,
        stock: matchStockItem(item, currentStock),
      }));

    return {
      items,
      rawLineCount: rawLines.length,
      filteredCount: items.length,
    };
  }

  global.SlipScanner = {
    scanSlip,
    parseSlipLine,
    matchStockItem,
    normalizeName,
    groupWordsIntoLines,
  };
})(window);
