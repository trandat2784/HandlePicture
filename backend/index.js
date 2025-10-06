// server/index.js
const express = require("express");
const multer = require("multer");
const sharp = require("sharp");
const path = require("path");
const fs = require("fs");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.static(path.join(__dirname, "public")));

const upload = multer({ dest: "uploads/" });

const ensureDir = (p) => { if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true }); };
ensureDir(path.join(__dirname, "public", "outputs"));

/**
 * Helper: write single-channel image from raw buffer
 * channels = 3 => we supply rgb bytes;
 * here we'll create images where G,B zeroed etc.
 */
async function createChannelImage(width, height, channelIndex, rgbBuffer, outPath) {
  // rgbBuffer is Buffer of length width*height*3 (R,G,B)
  const out = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const r = rgbBuffer[i * 3 + 0];
    const g = rgbBuffer[i * 3 + 1];
    const b = rgbBuffer[i * 3 + 2];
    let rr = 0, gg = 0, bb = 0;
    if (channelIndex === 0) { rr = r; }
    if (channelIndex === 1) { gg = g; }
    if (channelIndex === 2) { bb = b; }
    out[i * 3 + 0] = rr;
    out[i * 3 + 1] = gg;
    out[i * 3 + 2] = bb;
  }
  await sharp(out, { raw: { width, height, channels: 3 } }).png().toFile(outPath);
}

function rgbToCmykPixel(r, g, b) {
  // r,g,b in [0,255]
  if (r === 0 && g === 0 && b === 0) return [0,0,0,1];
  const R = r / 255, G = g / 255, B = b / 255;
  const K = 1 - Math.max(R, G, B);
  const C = (1 - R - K) / (1 - K);
  const M = (1 - G - K) / (1 - K);
  const Y = (1 - B - K) / (1 - K);
  // return C M Y K in [0,1]
  return [C, M, Y, K];
}

app.post("/upload", upload.single("image"), async (req, res) => {
  try {
    const tmpPath = req.file.path;
    // read image with sharp into raw RGB
    const image = sharp(tmpPath).removeAlpha();
    const meta = await image.metadata();
    const { width, height } = meta;
    const { data: rgbBuffer } = await image.raw().toBuffer({ resolveWithObject: true });

    const baseName = path.parse(req.file.originalname).name;
    const outputs = [];

    // 1) RGB channels
    const outR = path.join(__dirname, "public", "outputs", `${baseName}_R.png`);
    const outG = path.join(__dirname, "public", "outputs", `${baseName}_G.png`);
    const outB = path.join(__dirname, "public", "outputs", `${baseName}_B.png`);
    await createChannelImage(width, height, 0, rgbBuffer, outR);
    await createChannelImage(width, height, 1, rgbBuffer, outG);
    await createChannelImage(width, height, 2, rgbBuffer, outB);
    outputs.push(`/outputs/${path.basename(outR)}`, `/outputs/${path.basename(outG)}`, `/outputs/${path.basename(outB)}`);

    // 2) CMYK channels as grayscale images (visualization)
    // We'll create 4 grayscale images representing C, M, Y, K scaled to 0-255
    const cmykBuffers = {
      C: Buffer.alloc(width * height),
      M: Buffer.alloc(width * height),
      Y: Buffer.alloc(width * height),
      K: Buffer.alloc(width * height),
    };
    for (let i = 0; i < width * height; i++) {
      const r = rgbBuffer[i * 3 + 0];
      const g = rgbBuffer[i * 3 + 1];
      const b = rgbBuffer[i * 3 + 2];
      const [C, M, Y, K] = rgbToCmykPixel(r, g, b);
      cmykBuffers.C[i] = Math.round(C * 255);
      cmykBuffers.M[i] = Math.round(M * 255);
      cmykBuffers.Y[i] = Math.round(Y * 255);
      cmykBuffers.K[i] = Math.round(K * 255);
    }
    // helper to write grayscale raw (channels:1)
    async function writeGray(buf, outPath) {
      await sharp(buf, { raw: { width, height, channels: 1 } }).png().toFile(outPath);
    }
    const outC = path.join(__dirname, "public", "outputs", `${baseName}_C.png`);
    const outM = path.join(__dirname, "public", "outputs", `${baseName}_M.png`);
    const outY = path.join(__dirname, "public", "outputs", `${baseName}_Y.png`);
    const outK = path.join(__dirname, "public", "outputs", `${baseName}_K.png`);
    await writeGray(cmykBuffers.C, outC);
    await writeGray(cmykBuffers.M, outM);
    await writeGray(cmykBuffers.Y, outY);
    await writeGray(cmykBuffers.K, outK);
    outputs.push(`/outputs/${path.basename(outC)}`, `/outputs/${path.basename(outM)}`, `/outputs/${path.basename(outY)}`, `/outputs/${path.basename(outK)}`);

    // 3) K-means color clustering (server-side simple impl)
    // We'll do kmeans on RGB space with k=4 by default.
    const k = parseInt(req.body.k || "4", 10);
    // build array of points (option: sample if image is large)
    const maxSamples = 20000;
    const totalPixels = width * height;
    const sampleStride = Math.max(1, Math.floor(totalPixels / Math.min(totalPixels, maxSamples)));
    const points = [];
    for (let i = 0; i < totalPixels; i += sampleStride) {
      const r = rgbBuffer[i * 3 + 0];
      const g = rgbBuffer[i * 3 + 1];
      const b = rgbBuffer[i * 3 + 2];
      points.push([r, g, b]);
    }
    // simple k-means implementation (Euclidean)
    function kmeans(points, k, maxIter = 40) {
      // init: choose k random points
      const centers = [];
      for (let i = 0; i < k; i++) {
        centers.push(points[Math.floor(Math.random() * points.length)].slice());
      }
      let labels = new Array(points.length).fill(0);
      for (let iter = 0; iter < maxIter; iter++) {
        let changed = false;
        // assign
        for (let i = 0; i < points.length; i++) {
          let best = 0;
          let bestDist = Infinity;
          const p = points[i];
          for (let c = 0; c < k; c++) {
            const cc = centers[c];
            const d = (p[0]-cc[0])**2 + (p[1]-cc[1])**2 + (p[2]-cc[2])**2;
            if (d < bestDist) { bestDist = d; best = c; }
          }
          if (labels[i] !== best) { changed = true; labels[i] = best; }
        }
        // recompute centers
        const sums = Array.from({length:k}, () => [0,0,0]);
        const counts = new Array(k).fill(0);
        for (let i = 0; i < points.length; i++) {
          const l = labels[i];
          sums[l][0] += points[i][0];
          sums[l][1] += points[i][1];
          sums[l][2] += points[i][2];
          counts[l]++;
        }
        for (let c = 0; c < k; c++) {
          if (counts[c] > 0) {
            centers[c][0] = sums[c][0] / counts[c];
            centers[c][1] = sums[c][1] / counts[c];
            centers[c][2] = sums[c][2] / counts[c];
          }
        }
        if (!changed) break;
      }
      return {centers, labels};
    }
    const km = kmeans(points, k);
    // Now map every pixel to nearest center (we'll do full image)
    const outRgb = Buffer.alloc(width * height * 3);
    for (let i = 0; i < totalPixels; i++) {
      const r = rgbBuffer[i*3+0], g = rgbBuffer[i*3+1], b = rgbBuffer[i*3+2];
      // find nearest center among km.centers
      let best = 0, bestD = Infinity;
      for (let c = 0; c < km.centers.length; c++) {
        const cc = km.centers[c];
        const d = (r-cc[0])**2 + (g-cc[1])**2 + (b-cc[2])**2;
        if (d < bestD) { bestD = d; best = c; }
      }
      const center = km.centers[best];
      outRgb[i*3+0] = Math.round(center[0]);
      outRgb[i*3+1] = Math.round(center[1]);
      outRgb[i*3+2] = Math.round(center[2]);
    }
    const outKmeans = path.join(__dirname, "public", "outputs", `${baseName}_kmeans_k${k}.png`);
    await sharp(outRgb, { raw: { width, height, channels: 3 } }).png().toFile(outKmeans);
    outputs.push(`/outputs/${path.basename(outKmeans)}`);

    // cleanup upload
    fs.unlinkSync(tmpPath);

    return res.json({ ok: true, outputs });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ ok: false, error: err.message });
  }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log("Server listening on", PORT));
