import React from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Owner } from "../../components/Owner";
import { RiderView } from "../../components/Rider";
import { demoSeedState } from "../seed";
import type { AppState } from "../types";

const state = demoSeedState();
const setState = (() => undefined) as React.Dispatch<React.SetStateAction<AppState | null>>;
const showToast = () => undefined;

describe("Neon operational workflow safety locks", () => {
  it("does not render local-only Shop Owner actions for Neon-authenticated users", () => {
    const html = renderToStaticMarkup(React.createElement(Owner, {
      state, setState, showToast, onOrderAction: () => undefined, neonReadOnly: true,
    }));
    expect(html).toContain('data-testid="neon-shop-workflows-locked"');
    expect(html).not.toContain('data-testid="owner-new-shop"');
  });

  it("does not expose local demo riders or delivery actions to Neon-authenticated users", () => {
    const html = renderToStaticMarkup(React.createElement(RiderView, {
      state, setState, showToast, lockedRiderId: null, neonReadOnly: true,
    }));
    expect(html).toContain('data-testid="neon-rider-workflows-locked"');
    expect(html).not.toContain('data-testid="rider-pick-');
  });
});
