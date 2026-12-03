const { test, expect, region } = require("./support/fixtures");
const { solid, withPixels } = require("./support/png");

const WHITE = [255, 255, 255, 255];
const BLACK = [0, 0, 0, 255];
const RED = [255, 0, 0, 255];
const HIGHLIGHT = [255, 0, 150, 255];

const BEFORE = solid(40, 40, WHITE);
const AFTER = withPixels(BEFORE, [
  [10, 20, BLACK],
  [12, 22, RED],
]);

function changedImage(path, image = { before: BEFORE, after: AFTER }) {
  return { path, image };
}

function bar(page, filePath) {
  return region(page, filePath).locator(".mbg-image-tools");
}

function pixelDiffButton(page, filePath) {
  return bar(page, filePath).getByRole("button", { name: "Pixel diff" });
}

function status(page, filePath) {
  return bar(page, filePath).getByRole("status");
}

function viewButton(page, filePath, name) {
  return bar(page, filePath).getByRole("group", { name: "Pixel diff view" }).getByRole("button", { name });
}

// The color of a pixel of the pixel diff, as [r, g, b, a].
function canvasPixel(page, filePath, x, y) {
  return bar(page, filePath)
    .locator("canvas")
    .evaluate((canvas, [px, py]) => [...canvas.getContext("2d").getImageData(px, py, 1, 1).data], [x, y]);
}

async function openPixelDiff(page, filePath) {
  await pixelDiffButton(page, filePath).click();
  await expect(status(page, filePath)).not.toHaveText(/Comparing/);
}

test("a changed image gets a bar with Pixel diff and Reload images", async ({ page, github }) => {
  await github.openChanges(["a.js", changedImage("a.png")]);
  await expect(pixelDiffButton(page, "a.png")).toHaveAttribute("aria-expanded", "false");
  await expect(bar(page, "a.png").getByRole("button", { name: "Reload images" })).toBeVisible();
  // The bar goes right after GitHub's viewer.
  await expect(region(page, "a.png").locator(".FileRendererWrapper__fake + .mbg-image-tools")).toHaveCount(1);
  await expect(region(page, "a.js").locator(".mbg-image-tools")).toHaveCount(0);
});

test("an added image gets Reload images, but no pixel diff", async ({ page, github }) => {
  await github.openChanges([{ path: "new.png", image: { after: AFTER } }]);
  await expect(bar(page, "new.png").getByRole("button", { name: "Reload images" })).toBeVisible();
  await expect(pixelDiffButton(page, "new.png")).toHaveCount(0);
});

test("the pixel diff counts and highlights each changed pixel", async ({ page, github }) => {
  await github.openChanges([changedImage("a.png")]);
  await openPixelDiff(page, "a.png");
  await expect(pixelDiffButton(page, "a.png")).toHaveAttribute("aria-expanded", "true");
  await expect(status(page, "a.png")).toHaveText("2 of 1,600 pixels differ (0.13%).");
  await expect(viewButton(page, "a.png", "Highlight")).toHaveAttribute("aria-pressed", "true");

  expect(await canvasPixel(page, "a.png", 10, 20)).toEqual(HIGHLIGHT);
  expect(await canvasPixel(page, "a.png", 12, 22)).toEqual(HIGHLIGHT);
  // Unchanged pixels are faded, here white on white. Inside the box, too.
  expect(await canvasPixel(page, "a.png", 11, 21)).toEqual(WHITE);
  expect(await canvasPixel(page, "a.png", 0, 0)).toEqual(WHITE);
  // The box around the changes: a 2-pixel line, 4 pixels out from them.
  expect(await canvasPixel(page, "a.png", 5, 21)).toEqual(HIGHLIGHT);
  expect(await canvasPixel(page, "a.png", 6, 21)).toEqual(WHITE);
  expect(await canvasPixel(page, "a.png", 17, 21)).toEqual(HIGHLIGHT);
  expect(await canvasPixel(page, "a.png", 16, 21)).toEqual(WHITE);
});

test("an unchanged pixel shows as a faded gray", async ({ page, github }) => {
  const before = solid(10, 10, BLACK);
  const after = withPixels(before, [[9, 9, WHITE]]);
  await github.openChanges([changedImage("a.png", { before, after })]);
  await openPixelDiff(page, "a.png");
  const [r, g, b] = await canvasPixel(page, "a.png", 0, 0);
  expect(r).toBe(g);
  expect(g).toBe(b);
  expect(r).toBeGreaterThan(150);
  expect(r).toBeLessThan(255);
});

test("the views show the difference, the base image, and the head image", async ({ page, github }) => {
  await github.openChanges([changedImage("a.png")]);
  await openPixelDiff(page, "a.png");

  await viewButton(page, "a.png", "Difference").click();
  await expect(viewButton(page, "a.png", "Difference")).toHaveAttribute("aria-pressed", "true");
  await expect(viewButton(page, "a.png", "Highlight")).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => canvasPixel(page, "a.png", 0, 0)).toEqual(BLACK);
  expect(await canvasPixel(page, "a.png", 10, 20)).toEqual(WHITE);
  expect(await canvasPixel(page, "a.png", 12, 22)).toEqual([0, 255, 255, 255]);

  await viewButton(page, "a.png", "Before").click();
  await expect.poll(() => canvasPixel(page, "a.png", 10, 20)).toEqual(WHITE);

  await viewButton(page, "a.png", "After").click();
  await expect.poll(() => canvasPixel(page, "a.png", 10, 20)).toEqual(BLACK);
  expect(await canvasPixel(page, "a.png", 12, 22)).toEqual(RED);
});

test("a change of transparency alone shows in the Difference view", async ({ page, github }) => {
  const before = solid(4, 4, [255, 255, 255, 128]);
  const after = withPixels(before, [[1, 1, WHITE]]);
  await github.openChanges([changedImage("a.png", { before, after })]);
  await openPixelDiff(page, "a.png");
  await expect(status(page, "a.png")).toHaveText("1 of 16 pixels differs (6.25%).");
  await viewButton(page, "a.png", "Difference").click();
  await expect.poll(() => canvasPixel(page, "a.png", 1, 1)).toEqual([127, 127, 127, 255]);
  expect(await canvasPixel(page, "a.png", 0, 0)).toEqual(BLACK);
});

test("identical images have no differences", async ({ page, github }) => {
  await github.openChanges([changedImage("a.png", { before: BEFORE, after: BEFORE })]);
  await openPixelDiff(page, "a.png");
  await expect(status(page, "a.png")).toHaveText("No pixels differ.");
  expect(await canvasPixel(page, "a.png", 10, 20)).toEqual(WHITE);
});

test("images of different sizes are compared from the top-left corner", async ({ page, github }) => {
  const before = solid(4, 2, WHITE);
  const after = solid(2, 4, WHITE);
  await github.openChanges([changedImage("a.png", { before, after })]);
  await openPixelDiff(page, "a.png");
  // 12 pixels are in either image. Only the top-left 2 × 2 are in both.
  await expect(status(page, "a.png")).toHaveText(
    "8 of 12 pixels differ (66.67%). The size changes from 4 × 2 to 2 × 4."
  );
  await expect(bar(page, "a.png").locator("canvas")).toHaveJSProperty("width", 4);
  await expect(bar(page, "a.png").locator("canvas")).toHaveJSProperty("height", 4);
  expect(await canvasPixel(page, "a.png", 3, 0)).toEqual(HIGHLIGHT);
  expect(await canvasPixel(page, "a.png", 0, 3)).toEqual(HIGHLIGHT);
  // The corner that neither image has is padding: transparent, not changed.
  expect(await canvasPixel(page, "a.png", 3, 3)).toEqual([0, 0, 0, 0]);
  await viewButton(page, "a.png", "Difference").click();
  await expect.poll(() => canvasPixel(page, "a.png", 0, 0)).toEqual(BLACK);
  expect(await canvasPixel(page, "a.png", 3, 3)).toEqual([0, 0, 0, 0]);
});

function tolerance(page, filePath) {
  return bar(page, filePath).getByRole("slider", { name: "Tolerance" });
}

// A pixel that changes by 5 of 255 levels (1.96%), and one that changes fully.
const NOISY = withPixels(BEFORE, [
  [30, 30, [250, 250, 250, 255]],
  [10, 10, BLACK],
]);

test("the tolerance ignores small color changes", async ({ page, github }) => {
  await github.openChanges([changedImage("a.png", { before: BEFORE, after: NOISY })]);
  await openPixelDiff(page, "a.png");
  await expect(tolerance(page, "a.png")).toHaveValue("0");
  await expect(status(page, "a.png")).toHaveText("2 of 1,600 pixels differ (0.13%).");
  expect(await canvasPixel(page, "a.png", 30, 30)).toEqual(HIGHLIGHT);

  // 1.5% is 3 levels, less than the change.
  await tolerance(page, "a.png").fill("1.5");
  await expect(status(page, "a.png")).toHaveText(
    "2 of 1,600 pixels differ (0.13%). Color changes up to 1.5% are ignored."
  );

  // 2% is 5 levels, so the small change no longer counts.
  await tolerance(page, "a.png").fill("2");
  await expect(bar(page, "a.png").locator("output")).toHaveText("2%");
  await expect(tolerance(page, "a.png")).toHaveAttribute("aria-valuetext", "2%");
  await expect(status(page, "a.png")).toHaveText(
    "1 of 1,600 pixels differs (0.06%). Color changes up to 2% are ignored."
  );
  expect(await canvasPixel(page, "a.png", 30, 30)).not.toEqual(HIGHLIGHT);
  expect(await canvasPixel(page, "a.png", 10, 10)).toEqual(HIGHLIGHT);

  // The Difference view still shows every change.
  await viewButton(page, "a.png", "Difference").click();
  await expect.poll(() => canvasPixel(page, "a.png", 30, 30)).toEqual([5, 5, 5, 255]);
});

test("with all changes ignored, the status says so", async ({ page, github }) => {
  const after = withPixels(BEFORE, [[5, 5, [250, 250, 250, 255]]]);
  await github.openChanges([changedImage("a.png", { before: BEFORE, after })]);
  await openPixelDiff(page, "a.png");
  await tolerance(page, "a.png").fill("5");
  await expect(status(page, "a.png")).toHaveText("No pixels differ. Color changes up to 5% are ignored.");
});

test("a pixel that only one image has counts at any tolerance", async ({ page, github }) => {
  await github.openChanges([changedImage("a.png", { before: solid(2, 1, WHITE), after: solid(1, 1, WHITE) })]);
  await openPixelDiff(page, "a.png");
  await tolerance(page, "a.png").fill("25");
  await expect(status(page, "a.png")).toHaveText(
    "1 of 2 pixels differs (50%). The size changes from 2 × 1 to 1 × 1. Color changes up to 25% are ignored."
  );
});

test("one tolerance applies to every pixel diff on the page", async ({ page, github }) => {
  await github.openChanges([
    changedImage("a.png", { before: BEFORE, after: NOISY }),
    changedImage("b.png", { before: BEFORE, after: NOISY }),
  ]);
  await openPixelDiff(page, "a.png");
  await openPixelDiff(page, "b.png");
  await tolerance(page, "a.png").fill("2");
  await expect(tolerance(page, "b.png")).toHaveValue("2");
  await expect(status(page, "b.png")).toHaveText(/^1 of 1,600 pixels differs/);
});

test("an image that doesn't load shows an error", async ({ page, github }) => {
  await github.openChanges([changedImage("a.png", { before: BEFORE, after: "missing" })]);
  await pixelDiffButton(page, "a.png").click();
  await expect(status(page, "a.png")).toHaveText("Could not load the images. Click Reload images to try again.");
});

test("a second click on Pixel diff closes it", async ({ page, github }) => {
  await github.openChanges([changedImage("a.png")]);
  await openPixelDiff(page, "a.png");
  await pixelDiffButton(page, "a.png").click();
  await expect(pixelDiffButton(page, "a.png")).toHaveAttribute("aria-expanded", "false");
  await expect(bar(page, "a.png").locator(".mbg-pixel-diff")).toBeHidden();
});

test("Reload images loads GitHub's viewer again, in the same element", async ({ page, github }) => {
  await github.openChanges([changedImage("a.png")]);
  await expect.poll(() => github.viewerLoadCount("a.png")).toBe(1);
  const iframe = region(page, "a.png").locator("iframe");
  await iframe.evaluate((el) => (el.dataset.testMark = "original"));

  await bar(page, "a.png").getByRole("button", { name: "Reload images" }).click();
  await expect.poll(() => github.viewerLoadCount("a.png")).toBe(2);
  await expect(iframe).toHaveAttribute("data-test-mark", "original");
  await expect(region(page, "a.png").locator("iframe")).toHaveCount(1);
});

test("Reload images also loads the pixel diff's images again", async ({ page, github }) => {
  await github.openChanges([changedImage("a.png", { before: BEFORE, after: "missing" })]);
  await pixelDiffButton(page, "a.png").click();
  await expect(status(page, "a.png")).toHaveText(/Could not load/);

  await github.setImage("a.png", "after", AFTER);
  await bar(page, "a.png").getByRole("button", { name: "Reload images" }).click();
  await expect(status(page, "a.png")).toHaveText("2 of 1,600 pixels differ (0.13%).");
});

test("the pixel diff stays open when GitHub renders the diff again", async ({ page, github }) => {
  await github.openChanges(["a.js", changedImage("a.png")]);
  await openPixelDiff(page, "a.png");
  await viewButton(page, "a.png", "After").click();

  await github.unmount("a.png");
  await github.mount("a.png");
  await expect(pixelDiffButton(page, "a.png")).toHaveAttribute("aria-expanded", "true");
  await expect(viewButton(page, "a.png", "After")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => canvasPixel(page, "a.png", 10, 20)).toEqual(BLACK);
});

test("the bar goes away with GitHub's viewer", async ({ page, github }) => {
  await github.openChanges([changedImage("a.png")]);
  await expect(bar(page, "a.png")).toHaveCount(1);
  await region(page, "a.png").locator(".FileRendererWrapper__fake").evaluate((el) => el.remove());
  await expect(page.locator(".mbg-image-tools")).toHaveCount(0);
});

test("image diffs on other pages get no bar", async ({ page, github }) => {
  await github.open("/o/r/pull/1/commits", { files: [changedImage("a.png")] });
  await expect(region(page, "a.png").locator("iframe")).toBeAttached();
  await page.waitForTimeout(100);
  await expect(page.locator(".mbg-image-tools")).toHaveCount(0);
});

test.describe("keys", () => {
  // Taller than the screen, so the panel starts partly below it.
  const TALL = solid(400, 1000, WHITE);
  const TALL_AFTER = withPixels(TALL, [[5, 5, BLACK]]);

  // The panel's top and bottom, and the space between the sticky page header
  // and the bottom of the screen.
  function panelBounds(page, filePath) {
    return bar(page, filePath)
      .locator(".mbg-pixel-diff")
      .evaluate((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return { top, bottom, screenTop: 60, screenBottom: window.innerHeight };
      });
  }

  // True when the page does not scroll for two frames.
  function scrollStopped(page) {
    return page.evaluate(async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const before = window.scrollY;
      await frame();
      await frame();
      return window.scrollY === before;
    });
  }

  async function expectFullyOnScreen(page, filePath) {
    await expect
      .poll(async () => {
        const { top, bottom, screenTop, screenBottom } = await panelBounds(page, filePath);
        return top >= screenTop - 1 && bottom <= screenBottom + 1;
      })
      .toBe(true);
  }

  test("c opens the selected file's pixel diff, and a second c closes it", async ({ page, github }) => {
    await github.openChanges([changedImage("a.png"), "b.js"]);
    await page.keyboard.press("j");
    await page.keyboard.press("c");
    await expect(pixelDiffButton(page, "a.png")).toHaveAttribute("aria-expanded", "true");
    await expect(status(page, "a.png")).toHaveText("2 of 1,600 pixels differ (0.13%).");
    await page.keyboard.press("c");
    await expect(pixelDiffButton(page, "a.png")).toHaveAttribute("aria-expanded", "false");
    await expect(bar(page, "a.png").locator(".mbg-pixel-diff")).toBeHidden();
  });

  test("c scrolls the pixel diff down fully onto the screen", async ({ page, github }) => {
    await github.openChanges([changedImage("a.png", { before: TALL, after: TALL_AFTER }), "b.js"]);
    await page.keyboard.press("j");
    await page.keyboard.press("c");
    await expect(status(page, "a.png")).toHaveText(/of 400,000 pixels/);
    await expectFullyOnScreen(page, "a.png");
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  });

  test("c scrolls the pixel diff up fully onto the screen", async ({ page, github }) => {
    await github.openChanges([changedImage("a.png", { before: TALL, after: TALL_AFTER }), "b.js"]);
    await page.keyboard.press("j");
    await page.keyboard.press("c");
    await expectFullyOnScreen(page, "a.png");
    await page.keyboard.press("c");
    await expect(bar(page, "a.png").locator(".mbg-pixel-diff")).toBeHidden();
    // Scroll the bar up under the sticky header. The panel is hidden, so its
    // own bounds are all zero: check the bar, and wait for the scroll to stop.
    await page.mouse.wheel(0, 800);
    await expect.poll(() => bar(page, "a.png").evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThan(60);
    await expect.poll(() => scrollStopped(page)).toBe(true);
    await page.keyboard.press("c");
    await expectFullyOnScreen(page, "a.png");
  });

  test("c scrolls a retry onto the screen after a failed load", async ({ page, github }) => {
    await github.openChanges([changedImage("a.png", { before: TALL, after: "missing" }), "b.js"]);
    await page.keyboard.press("j");
    await page.keyboard.press("c");
    await expect(status(page, "a.png")).toHaveText(/Could not load/);
    await page.keyboard.press("c");
    await github.setImage("a.png", "after", TALL_AFTER);
    // Hold the images, so the retry takes longer than the reveal's settle time.
    await page.route("**/o/r/head/**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await route.fallback();
    });
    await page.keyboard.press("c");
    await expect(status(page, "a.png")).toHaveText(/of 400,000 pixels/);
    await expectFullyOnScreen(page, "a.png");
  });

  test("c scrolls the pixel diff onto the screen after GitHub renders the diff again", async ({ page, github }) => {
    await github.openChanges([changedImage("a.png", { before: TALL, after: TALL_AFTER }), "b.js"]);
    // Hold the images, so the comparison is still pending when the diff is replaced.
    await page.route("**/o/r/head/**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await route.fallback();
    });
    await page.keyboard.press("j");
    await page.keyboard.press("c");
    await expect(status(page, "a.png")).toHaveText(/Comparing/);
    await github.unmount("a.png");
    await github.mount("a.png");
    await expect(status(page, "a.png")).toHaveText(/of 400,000 pixels/);
    await expectFullyOnScreen(page, "a.png");
  });

  test("c keeps the pixel diff below the toolbar and the file's header", async ({ page, github }) => {
    await github.openChanges([changedImage("a.png", { before: TALL, after: TALL_AFTER }), "b.js"], { toolbar: true });
    await page.keyboard.press("j");
    await page.keyboard.press("c");
    await expect(status(page, "a.png")).toHaveText(/of 400,000 pixels/);
    // The panel is taller than the space below the headers, so its top goes
    // right below them. The toolbar ends at 109, and the file header is 40 high.
    await expect.poll(async () => Math.abs((await panelBounds(page, "a.png")).top - 149)).toBeLessThanOrEqual(1);
  });

  test("c doesn't scroll a pixel diff that is fully on the screen", async ({ page, github }) => {
    await github.openChanges([changedImage("a.png"), "b.js"]);
    await page.keyboard.press("j");
    const before = await page.evaluate(() => window.scrollY);
    await page.keyboard.press("c");
    await expect(status(page, "a.png")).toHaveText(/pixels differ/);
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
  });

  test("r reloads the selected file's images", async ({ page, github }) => {
    await github.openChanges([changedImage("a.png"), changedImage("b.png")]);
    await expect.poll(() => github.viewerLoadCount("b.png")).toBe(1);
    await page.keyboard.press("j");
    await page.keyboard.press("j");
    await page.keyboard.press("r");
    await expect.poll(() => github.viewerLoadCount("b.png")).toBe(2);
    expect(github.viewerLoadCount("a.png")).toBe(1);
  });

  test("r and c do nothing without a selected image file", async ({ page, github }) => {
    await github.openChanges(["a.js", changedImage("b.png")]);
    await expect.poll(() => github.viewerLoadCount("b.png")).toBe(1);
    await page.keyboard.press("c");
    await page.keyboard.press("r");
    await page.keyboard.press("j");
    await page.keyboard.press("c");
    await page.keyboard.press("r");
    await page.waitForTimeout(100);
    await expect(pixelDiffButton(page, "b.png")).toHaveAttribute("aria-expanded", "false");
    expect(github.viewerLoadCount("b.png")).toBe(1);
  });

  test("r and c are ignored while you type", async ({ page, github }) => {
    await github.openChanges([changedImage("a.png")]);
    await expect.poll(() => github.viewerLoadCount("a.png")).toBe(1);
    await page.keyboard.press("j");
    await page.locator("#comment").focus();
    await page.keyboard.press("c");
    await page.keyboard.press("r");
    await expect(page.locator("#comment")).toHaveValue("cr");
    await page.waitForTimeout(100);
    await expect(pixelDiffButton(page, "a.png")).toHaveAttribute("aria-expanded", "false");
    expect(github.viewerLoadCount("a.png")).toBe(1);
  });
});
