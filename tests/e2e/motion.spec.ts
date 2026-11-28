import { test, expect, type Page } from "@playwright/test";
import { mockChat, fakeAssistant, type ChatBody, type MockReply } from "./mockChat";
import { lastReply, sendMessage, signInAsGuest, waitForHome } from "./helpers";

/**
 * Motion and animation guarantees: animations stay compositor-only (transform/opacity), the splash hands
 * over to the real mascot without a second blob, and "reduce motion" stops animations but keeps states readable.
 */
test.use({ reducedMotion: "no-preference" });

const mascotState = (page: Page) => page.locator("[data-state]").last().getAttribute("data-state");
/** The animation running on the mascot's body layer. */
const bodyAnimation = (page: Page) =>
  page.evaluate(() => {
    const wrap = [...document.querySelectorAll<HTMLElement>("[data-state]")].at(-1)!;
    const body = wrap.querySelector<HTMLElement>(":scope > div")!;
    const cs = getComputedStyle(body);
    return { name: cs.animationName, duration: cs.animationDuration, transform: cs.transform };
  });

/** A mock whose replies wait until release() is called (to hold the "thinking" state). */
function gatedAssistant() {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  return {
    release: () => open(),
    handler: async (body: ChatBody): Promise<MockReply> => {
      await gate;
      return fakeAssistant(body);
    },
  };
}

test("every keyframe animates only transform and opacity (60fps rule)", async ({ page }) => {
  await signInAsGuest(page);
  await page.goto("/signin"); // also loads the sign-in styles
  await page.goto("/");
  await waitForHome(page);
  const offenders = await page.evaluate(() => {
    const allowed = new Set(["transform", "opacity", "offset", "animation-timing-function", "translate", "scale", "rotate"]);
    const bad: string[] = [];
    for (const sheet of [...document.styleSheets]) {
      let rules: CSSRuleList;
      try {
        rules = sheet.cssRules;
      } catch {
        continue; // cross-origin (fonts)
      }
      const visit = (list: CSSRuleList) => {
        for (const rule of [...list]) {
          if (rule instanceof CSSKeyframesRule) {
            for (const frame of [...rule.cssRules] as CSSKeyframeRule[]) {
              for (const prop of [...frame.style]) {
                if (!allowed.has(prop) && !prop.startsWith("--")) bad.push(`${rule.name}: ${prop}`);
              }
            }
          } else if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) {
            visit((rule as CSSGroupingRule).cssRules);
          }
        }
      };
      visit(rules);
    }
    return [...new Set(bad)];
  });
  expect(offenders).toEqual([]);
});

test("splash lands exactly on the real mascot (no second Puddle beside it, also with the desktop sidebar)", async ({ page }) => {
  await page.goto("/signin");
  await page.getByRole("button", { name: "Continue as guest" }).click();
  await page.waitForURL((u) => u.pathname === "/");
  // near the end of the lift, while both the splash blob and the real mascot are on screen
  await page.waitForFunction(() => {
    const blob = document.querySelector("canvas")?.nextElementSibling as HTMLElement | null;
    return !!blob && blob.getBoundingClientRect().top < 120;
  });
  await page.waitForTimeout(500);
  const gap = await page.evaluate(() => {
    const blob = (document.querySelector("canvas")?.nextElementSibling as HTMLElement | null)?.getBoundingClientRect();
    const real = document.querySelector('[aria-label="Talk to Puddle (voice mode)"]')!.getBoundingClientRect();
    if (!blob) return 0; // splash already finished: nothing to compare
    return Math.hypot(blob.x + blob.width / 2 - (real.x + real.width / 2), blob.y + blob.height / 2 - (real.y + real.height / 2));
  });
  expect(gap).toBeLessThan(6);
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("animations stop, states stay readable", async ({ page }) => {
    await signInAsGuest(page);
    expect((await bodyAnimation(page)).name).toBe("none"); // no breathing
    // the mascot shows immediately (its fade-in is delayed for the splash, which reduced motion skips)
    const layerOpacity = await page.getByRole("button", { name: "Talk to Puddle (voice mode)" }).evaluate((el) => getComputedStyle(el.parentElement!).opacity);
    expect(layerOpacity).toBe("1");
    const gated = gatedAssistant();
    await mockChat(page, gated.handler);
    await sendMessage(page, "Hello");
    await expect.poll(() => mascotState(page)).toBe("thinking");
    const thinking = await bodyAnimation(page);
    expect(thinking.name).toBe("none");
    // the thinking dots are still shown (static) so the state is readable without motion
    await expect
      .poll(() =>
        page.evaluate(() => {
          const wrap = [...document.querySelectorAll<HTMLElement>("[data-state]")].at(-1)!;
          return getComputedStyle(wrap.querySelector<HTMLElement>('[class*="dots"]')!).opacity;
        })
      )
      .toBe("1");
    gated.release();
    await lastReply(page);
    // bubbles appear without animation
    const bubbleAnim = await page.getByRole("log").getByText("Hello", { exact: true }).evaluate((el) => getComputedStyle(el).animationName);
    expect(bubbleAnim).toBe("none");
  });
});
