// Adds a bar below each image diff on a PR's Files changed page:
//   Reload images  Loads GitHub's image viewer again, for when its images
//                  don't load. The rest of the page stays as it is.
//   Pixel diff     Compares the base and head images pixel by pixel, and
//                  shows each changed pixel, after the Kaleidoscope app. A
//                  tolerance ignores small color changes, such as rendering
//                  noise in snapshots.
//
// GitHub shows an image diff in an iframe from viewscreen.githubusercontent.com.
// The iframe's URL holds the image URLs as hex: enc_url1 is the base image
// and enc_url2 is the head image. An added or deleted image has only
// enc_url, so it gets the reload button but no pixel diff.
//
// Keys act on the bar of the selected file, which file-nav.js tags:
//   r  Reload images
//   c  Pixel diff: open it and scroll it fully onto the screen, or close it
//
// The bar goes right after GitHub's viewer, inside the diff. GitHub can
// re-render or replace the diff at any time, so the bar is checked after DOM
// changes, and the pixel diff's state is kept by the viewer's URL.

const IMAGE_DIFF_PAGE = /^\/[^/]+\/[^/]+\/pull\/\d+\/(changes|files)(\/|$)/;
const VIEWER = '[data-type="img"] iframe[src^="https://viewscreen.githubusercontent.com/"]';
const BAR = "mbg-image-tools";
const MODES = [
  ["highlight", "Highlight"],
  ["difference", "Difference"],
  ["before", "Before"],
  ["after", "After"],
];

// Changed pixels, and the box around them. Unchanged pixels are a faded gray.
const HIGHLIGHT = [255, 0, 150];
const FADE = 0.3;

// The tolerance, in percent of a color channel's range. A pixel counts as
// changed when one of its channels changes by more than this. One value
// applies to every pixel diff on the page. It is not saved.
const MAX_TOLERANCE = 25;
let tolerance = 0;

// A pixel that only one image has. It counts as changed at any tolerance.
const MISSING = 255;

// Redraws each panel, by panel, for a change of the tolerance.
const refreshers = new WeakMap();

// Pixel diff state by viewer URL: { open, mode, result }, where result is
// the promise of the comparison. A comparison holds the pixels of both
// images, so it is released when its viewer leaves the page. The open state
// and the view stay, so the panel opens again when GitHub shows the viewer
// again.
const states = new Map();

let imageSyncScheduled = false;
new MutationObserver(scheduleImageSync).observe(document.documentElement, {
  subtree: true,
  childList: true,
  attributes: true,
  attributeFilter: ["src"],
});
scheduleImageSync();

function scheduleImageSync() {
  if (imageSyncScheduled) return;
  imageSyncScheduled = true;
  requestAnimationFrame(() => {
    imageSyncScheduled = false;
    syncImageBars();
  });
}

// Gives each image viewer a bar, and removes bars whose viewer is gone. Only
// writes to the DOM when something is out of place, because each write
// triggers the observer again.
function syncImageBars() {
  const live = new Set();
  if (IMAGE_DIFF_PAGE.test(location.pathname)) addImageBars(live);
  releaseComparisons(live);
}

function addImageBars(live) {
  for (const iframe of document.querySelectorAll(VIEWER)) {
    const urls = imageUrls(iframe.src);
    if (!urls) continue;
    const anchor = iframe.closest('[data-type="img"]').parentElement;
    if (!anchor?.parentElement) continue;
    const key = viewerKey(iframe.src);
    live.add(key);
    let bar = anchor.parentElement.querySelector(`:scope > .${BAR}`);
    if (bar && bar.dataset.mbgViewer !== key) {
      bar.remove();
      bar = null;
    }
    if (!bar) bar = buildBar(key, urls);
    if (anchor.nextElementSibling !== bar) anchor.after(bar);
  }

  for (const bar of document.querySelectorAll(`.${BAR}`)) {
    if (!viewerOf(bar)) bar.remove();
  }
}

// Frees the pixels of each comparison whose viewer is not on the page, such
// as after a move to another PR.
function releaseComparisons(live) {
  for (const [key, state] of states) {
    if (state.result && !live.has(key)) state.result = null;
  }
}

// The viewer that the bar belongs to: the one right before it.
function viewerOf(bar) {
  return bar.previousElementSibling?.querySelector(VIEWER) || null;
}

// The viewer's URL without its hash, which only names the frame.
function viewerKey(src) {
  return src.split("#")[0];
}

// The image URLs in the viewer's URL: [base, head] for a changed image, or
// [image] for an added or deleted one. Only GitHub's own image hosts count.
function imageUrls(src) {
  let params;
  try {
    params = new URL(src).searchParams;
  } catch {
    return null;
  }
  const urls = params.has("enc_url1")
    ? [params.get("enc_url1"), params.get("enc_url2")].map(fromHex)
    : [fromHex(params.get("enc_url"))];
  return urls.every(isGitHubImageUrl) ? urls : null;
}

function fromHex(hex) {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return new TextDecoder().decode(bytes);
}

function isGitHubImageUrl(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && hostname.endsWith(".githubusercontent.com");
  } catch {
    return false;
  }
}

function stateFor(key) {
  if (!states.has(key)) states.set(key, { open: false, mode: "highlight", result: null });
  return states.get(key);
}

function element(tag, props = {}, children = []) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name === "text") el.textContent = value;
    else el.setAttribute(name, value);
  }
  el.append(...children);
  return el;
}

function buildBar(key, urls) {
  const state = stateFor(key);
  const bar = element("div", { class: BAR, "data-mbg-viewer": key });
  const buttons = element("div", { class: "mbg-image-buttons" });
  bar.append(buttons);

  if (urls.length === 2) {
    const toggle = element("button", {
      type: "button",
      class: "mbg-image-button mbg-pixel-diff-toggle",
      "aria-expanded": String(state.open),
      "aria-keyshortcuts": "c",
      text: "Pixel diff",
    });
    const panel = buildPanel(state, urls);
    toggle.addEventListener("click", () => {
      state.open = !state.open;
      toggle.setAttribute("aria-expanded", String(state.open));
      panel.hidden = !state.open;
      if (state.open) showPixelDiff(panel, state, urls);
      else {
        state.result = null; // Free the pixels.
        // The next open compares again. A reveal waits for that comparison,
        // not for the result of this one.
        delete panel.dataset.mbgReady;
      }
    });
    buttons.append(toggle);
    bar.append(panel);
    if (state.open) showPixelDiff(panel, state, urls);
  }

  const reload = element("button", {
    type: "button",
    class: "mbg-image-button mbg-image-reload",
    title: "Load this image diff again, without a reload of the page",
    "aria-keyshortcuts": "r",
    text: "↻ Reload images",
  });
  reload.addEventListener("click", () => {
    reloadViewer(viewerOf(bar));
    if (state.open) {
      state.result = null;
      showPixelDiff(bar.querySelector(".mbg-pixel-diff"), state, urls);
    }
  });
  buttons.append(reload);
  return bar;
}

// A frame loads again when it is put back in the document. The element stays
// the same, so GitHub keeps its reference to it, and the new frame reports
// its size to GitHub as the first one did.
function reloadViewer(iframe) {
  if (!iframe) return;
  const parent = iframe.parentNode;
  const next = iframe.nextSibling;
  iframe.remove();
  parent.insertBefore(iframe, next);
}

// Capture phase, so GitHub's own handlers don't see keys we act on.
document.addEventListener(
  "keydown",
  (event) => {
    if (event.key !== "r" && event.key !== "c") return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
    if (!IMAGE_DIFF_PAGE.test(location.pathname)) return;
    const bar = selectedBar();
    if (!bar) return;

    if (event.key === "r") {
      bar.querySelector(".mbg-image-reload")?.click();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const toggle = bar.querySelector(".mbg-pixel-diff-toggle");
    if (!toggle) return;
    event.preventDefault();
    event.stopPropagation();
    toggle.click();
    if (toggle.getAttribute("aria-expanded") === "true") revealPanel(bar.dataset.mbgViewer);
  },
  true
);

// The bar of the file that file-nav.js selected, or null.
function selectedBar() {
  const region = document.querySelector('[role="region"][id^="diff-"][data-mbg-selected]');
  const bar = region?.querySelector(`.${BAR}`);
  return bar && viewerOf(bar) ? bar : null;
}

// Scrolls the pixel diff of the viewer with the given key fully onto the
// screen, the least distance needed, as j and k do for a file. The panel
// grows when the comparison is done, so keep it on the screen until then,
// and for a short time after, as the layout settles. GitHub can replace the
// diff, and with it the panel, so the panel is found again each frame. Any
// scroll input or other key from the user stops this, and so does a close.
const REVEAL_WAIT_MS = 10000;
const REVEAL_SETTLE_MS = 600;
let revealId = 0;

function revealPanel(key) {
  const id = ++revealId;
  const start = performance.now();
  let readyAt = 0;
  const step = () => {
    if (id !== revealId || !states.get(key)?.open) return;
    const panel = panelFor(key);
    if (panel && !panel.hidden) scrollFullyOnScreen(panel);
    // A replaced panel compares again, so the settle time starts again when
    // it is ready.
    if (!panel || panel.hidden || !panel.dataset.mbgReady) readyAt = 0;
    else if (!readyAt) readyAt = performance.now();
    const now = performance.now();
    if (readyAt ? now - readyAt < REVEAL_SETTLE_MS : now - start < REVEAL_WAIT_MS) requestAnimationFrame(step);
  };
  step();
}

function panelFor(key) {
  for (const bar of document.querySelectorAll(`.${BAR}`)) {
    if (bar.dataset.mbgViewer === key) return bar.querySelector(".mbg-pixel-diff");
  }
  return null;
}

function scrollFullyOnScreen(panel) {
  const rect = panel.getBoundingClientRect();
  const top = coveredTop(panel);
  const bottom = window.innerHeight;
  let offset = 0;
  if (rect.top < top || rect.height > bottom - top) offset = rect.top - top;
  else if (rect.bottom > bottom) offset = rect.bottom - bottom;
  if (Math.abs(offset) > 1) window.scrollBy({ top: offset, behavior: "instant" });
}

// The part of the screen's top that sticky headers cover once the panel is
// there: GitHub's page chrome, and the sticky header of the panel's file.
function coveredTop(panel) {
  const region = panel.closest('[role="region"][id^="diff-"]');
  const heading = region && document.getElementById(region.getAttribute("aria-labelledby"));
  for (let node = heading; node && node !== region; node = node.parentElement) {
    if (isSticky(node)) return pageChromeBottom() + node.getBoundingClientRect().height;
  }
  return pageChromeBottom();
}

// Bottom edge of the sticky or fixed page chrome at the top of the screen.
// GitHub stacks bars there: the page header, and the Files changed toolbar
// below it. So look again below each bar that is found. Each diff's own
// sticky file header is ignored, and so is anything taller than half the
// screen, which is a column and not a bar.
function pageChromeBottom() {
  let bottom = 0;
  const seen = new Set();
  for (let pass = 0; pass < 4; pass++) {
    const y = bottom + 1;
    if (y >= window.innerHeight / 2) break;
    let found = bottom;
    for (const el of document.elementsFromPoint(window.innerWidth / 2, y)) {
      for (let node = el; node && node !== document.body; node = node.parentElement) {
        if (seen.has(node)) break;
        seen.add(node);
        if (node.closest('[role="region"][id^="diff-"]') || !isSticky(node)) continue;
        const rect = node.getBoundingClientRect();
        if (rect.height < window.innerHeight / 2) found = Math.max(found, rect.bottom);
      }
    }
    if (found <= bottom) break;
    bottom = found;
  }
  return bottom;
}

function isSticky(node) {
  const position = getComputedStyle(node).position;
  return position === "sticky" || position === "fixed";
}

for (const type of ["wheel", "touchstart", "mousedown"]) {
  window.addEventListener(type, () => revealId++, { passive: true, capture: true });
}
// Window capture runs before the key handler above, so c starts a new reveal.
window.addEventListener("keydown", () => revealId++, true);

function buildPanel(state, urls) {
  const panel = element("div", { class: "mbg-pixel-diff" });
  panel.hidden = !state.open;
  const modes = element("div", { class: "mbg-pixel-diff-modes", role: "group", "aria-label": "Pixel diff view" });
  for (const [mode, label] of MODES) {
    const button = element("button", {
      type: "button",
      class: "mbg-image-button",
      "data-mode": mode,
      "aria-pressed": String(state.mode === mode),
      text: label,
    });
    button.addEventListener("click", () => {
      state.mode = mode;
      for (const other of modes.children) other.setAttribute("aria-pressed", String(other === button));
      showPixelDiff(panel, state, urls);
    });
    modes.append(button);
  }
  const status = element("span", { class: "mbg-pixel-diff-status", role: "status" });
  const canvas = element("canvas", { class: "mbg-pixel-diff-canvas", width: "0", height: "0" });
  panel.append(
    element("div", { class: "mbg-pixel-diff-header" }, [modes, buildTolerance(), status]),
    element("div", { class: "mbg-pixel-diff-stage" }, [canvas])
  );
  refreshers.set(panel, () => showPixelDiff(panel, state, urls));
  return panel;
}

function buildTolerance() {
  const slider = element("input", {
    type: "range",
    class: "mbg-pixel-diff-tolerance-slider",
    min: "0",
    max: String(MAX_TOLERANCE),
    step: "0.5",
    value: String(tolerance),
    "aria-label": "Tolerance",
    "aria-valuetext": `${tolerance}%`,
  });
  // The slider tells assistive technology its value, so the shown value is
  // hidden from it. An output is a status region, like the panel's status.
  const value = element("output", {
    class: "mbg-pixel-diff-tolerance-value",
    "aria-hidden": "true",
    text: `${tolerance}%`,
  });
  slider.addEventListener("input", () => setTolerance(Number(slider.value)));
  return element("label", { class: "mbg-pixel-diff-tolerance", title: "Ignore color changes up to this size" }, [
    "Tolerance",
    slider,
    value,
  ]);
}

// Sets the tolerance for every pixel diff on the page, and redraws the open
// ones once per frame, since a slider sends many changes.
let toleranceFrame = 0;
function setTolerance(value) {
  tolerance = Math.min(Math.max(value, 0), MAX_TOLERANCE);
  for (const slider of document.querySelectorAll(".mbg-pixel-diff-tolerance-slider")) {
    if (Number(slider.value) !== tolerance) slider.value = String(tolerance);
    slider.setAttribute("aria-valuetext", `${tolerance}%`);
  }
  for (const output of document.querySelectorAll(".mbg-pixel-diff-tolerance-value")) {
    output.textContent = `${tolerance}%`;
  }
  cancelAnimationFrame(toleranceFrame);
  toleranceFrame = requestAnimationFrame(() => {
    for (const panel of document.querySelectorAll(".mbg-pixel-diff:not([hidden])")) refreshers.get(panel)?.();
  });
}

// The largest channel change that the tolerance ignores.
function toleranceThreshold() {
  return Math.floor((tolerance / 100) * 255);
}

async function showPixelDiff(panel, state, urls) {
  const status = panel.querySelector(".mbg-pixel-diff-status");
  const canvas = panel.querySelector("canvas");
  if (!state.result) {
    const pending = compareImages(urls);
    state.result = pending;
    // A failed load is not kept, so the next try loads the images again. A
    // newer comparison, such as from Reload images, stays.
    pending.catch(() => {
      if (state.result === pending) state.result = null;
    });
  }
  const result = state.result;
  if (!panel.dataset.mbgReady) status.textContent = "Comparing the images…";

  let diff;
  try {
    diff = await result;
  } catch {
    // A newer comparison replaced this one, or the panel closed.
    if ((state.result && state.result !== result) || !state.open) return;
    status.textContent = "Could not load the images. Click Reload images to try again.";
    panel.dataset.mbgReady = "error";
    canvas.width = canvas.height = 0;
    return;
  }
  // Another click may have started a newer comparison, or closed the panel.
  if (result !== state.result || !state.open) return;

  const measure = measureDiff(diff, toleranceThreshold());
  status.textContent = describeDiff(diff, measure);
  drawPixelDiff(canvas, diff, measure, state.mode);
  panel.dataset.mbgReady = "true";
}

function loadPixels(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // The image hosts allow CORS, so a canvas can read the pixels.
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(img, 0, 0);
      try {
        resolve(context.getImageData(0, 0, canvas.width, canvas.height));
      } catch (error) {
        reject(error);
      }
    };
    img.onerror = () => reject(new Error(`Could not load ${url}`));
    img.src = url;
  });
}

// Compares the images from their top-left corners. For each pixel, keeps
// the largest change of a channel, so a new tolerance needs no new
// comparison. Where only one image has a pixel, because the sizes differ,
// the change is MISSING. Where neither image has a pixel, it is padding,
// and its change is 0.
async function compareImages([baseUrl, headUrl]) {
  const [before, after] = await Promise.all([loadPixels(baseUrl), loadPixels(headUrl)]);
  const width = Math.max(before.width, after.width);
  const height = Math.max(before.height, after.height);
  const delta = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = pixelIndex(before, x, y);
      const b = pixelIndex(after, x, y);
      if (a < 0 && b < 0) continue;
      if (a < 0 || b < 0) {
        delta[y * width + x] = MISSING;
        continue;
      }
      let largest = 0;
      for (let c = 0; c < 4; c++) {
        const change = Math.abs(before.data[a + c] - after.data[b + c]);
        if (change > largest) largest = change;
      }
      delta[y * width + x] = largest;
    }
  }

  // The pixels that either image has.
  const overlap = Math.min(before.width, after.width) * Math.min(before.height, after.height);
  const total = before.width * before.height + after.width * after.height - overlap;
  return { before, after, width, height, delta, total };
}

// The changed pixels at a threshold: their count and the box around them.
// A pixel that only one image has always counts.
function measureDiff({ width, height, delta }, threshold) {
  let count = 0;
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const change = delta[y * width + x];
      if (!isChanged(change, threshold)) continue;
      count++;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return { threshold, count, box: count ? { left, top, right, bottom } : null };
}

function isChanged(change, threshold) {
  return change > threshold || change === MISSING;
}

// The index of the pixel's first byte, or -1 if the image has no such pixel.
function pixelIndex(image, x, y) {
  return x < image.width && y < image.height ? (y * image.width + x) * 4 : -1;
}

function describeDiff({ before, after, total }, { count }) {
  const sizes =
    before.width === after.width && before.height === after.height
      ? ""
      : ` The size changes from ${before.width} × ${before.height} to ${after.width} × ${after.height}.`;
  const ignored = tolerance > 0 ? ` Color changes up to ${tolerance}% are ignored.` : "";
  if (count === 0) return `No pixels differ.${ignored}`;
  const percent = (count / total) * 100;
  const shown = percent < 0.01 ? "less than 0.01" : String(Number(percent.toFixed(2)));
  const verb = count === 1 ? "differs" : "differ";
  return `${count.toLocaleString()} of ${total.toLocaleString()} pixels ${verb} (${shown}%).${sizes}${ignored}`;
}

function drawPixelDiff(canvas, diff, measure, mode) {
  const { before, after, width, height } = diff;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, width, height);

  if (mode === "before" || mode === "after") {
    context.putImageData(mode === "before" ? before : after, 0, 0);
    return;
  }

  const out = context.createImageData(width, height);
  if (mode === "difference") paintDifference(out.data, diff);
  else paintHighlight(out.data, diff, measure.threshold);
  context.putImageData(out, 0, 0);
  if (mode === "highlight" && measure.box) strokeBox(context, diff, measure.box);
}

// Each changed pixel in the highlight color, on a faded gray copy of the
// head image. Padding stays transparent. Changes within the tolerance show
// as unchanged.
function paintHighlight(data, { before, after, width, height, delta }, threshold) {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (isPadding(before, after, x, y)) continue;
      if (isChanged(delta[y * width + x], threshold)) {
        data.set(HIGHLIGHT, i);
      } else {
        const source = pixelIndex(after, x, y) >= 0 ? after : before;
        const gray = grayOverWhite(source.data, pixelIndex(source, x, y));
        const faded = 255 - (255 - gray) * FADE;
        data[i] = data[i + 1] = data[i + 2] = faded;
      }
      data[i + 3] = 255;
    }
  }
}

// The absolute difference of each color channel: black where the images
// match. It uses the raw channel values, as compareImages does. A change of
// transparency adds to each color channel, so it shows as gray even where
// the colors match. Where only one image has a pixel, it shows that pixel.
// Padding stays transparent.
function paintDifference(data, { before, after, width, height }) {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (isPadding(before, after, x, y)) continue;
      const a = pixelIndex(before, x, y);
      const b = pixelIndex(after, x, y);
      if (a < 0 || b < 0) {
        const [image, index] = a < 0 ? [after, b] : [before, a];
        for (let c = 0; c < 3; c++) data[i + c] = overWhite(image.data, index, c);
      } else {
        const alpha = Math.abs(before.data[a + 3] - after.data[b + 3]);
        for (let c = 0; c < 3; c++) {
          data[i + c] = Math.max(Math.abs(before.data[a + c] - after.data[b + c]), alpha);
        }
      }
      data[i + 3] = 255;
    }
  }
}

// A point that neither image has, when one is wider and the other taller.
function isPadding(before, after, x, y) {
  return pixelIndex(before, x, y) < 0 && pixelIndex(after, x, y) < 0;
}

// A channel's value with the pixel drawn on white, so transparent pixels
// show as white.
function overWhite(pixels, index, channel) {
  const alpha = pixels[index + 3] / 255;
  return pixels[index + channel] * alpha + 255 * (1 - alpha);
}

function grayOverWhite(pixels, index) {
  return 0.299 * overWhite(pixels, index, 0) + 0.587 * overWhite(pixels, index, 1) + 0.114 * overWhite(pixels, index, 2);
}

// A box around the changed pixels, so a small change is easy to find in a
// large image. The line scales with the image, since it is shown scaled down.
function strokeBox(context, { width, height }, box) {
  const line = Math.max(2, Math.round(Math.max(width, height) / 300));
  const gap = line * 2;
  context.strokeStyle = `rgb(${HIGHLIGHT.join(", ")})`;
  context.lineWidth = line;
  context.strokeRect(
    box.left - gap - line / 2,
    box.top - gap - line / 2,
    box.right - box.left + 1 + 2 * gap + line,
    box.bottom - box.top + 1 + 2 * gap + line
  );
}
