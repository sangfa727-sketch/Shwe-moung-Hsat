// @vitest-environment happy-dom

import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { NeonAdmin } from "../NeonAdmin";
import { seedState } from "@/lib/seed";
import type { NeonAdminCategory, NeonAdminShop } from "@/lib/neon-admin";

const api = vi.hoisted(() => ({
  assignNeonAdminRider: vi.fn(),
  createNeonAdminCategory: vi.fn(),
  createNeonAdminWard: vi.fn(),
  deleteNeonAdminCategory: vi.fn(),
  deleteNeonAdminWard: vi.fn(),
  getNeonAdminSettlement: vi.fn(),
  listNeonAdminCategories: vi.fn(),
  listNeonAdminRiders: vi.fn(),
  listNeonAdminShops: vi.fn(),
  listNeonAdminWards: vi.fn(),
  markNeonAdminSettlement: vi.fn(),
  reviewNeonAdminShop: vi.fn(),
  updateNeonAdminCategory: vi.fn(),
  uploadNeonAdminCategoryImage: vi.fn(),
  updateNeonAdminWard: vi.fn(),
  unassignNeonAdminRider: vi.fn(),
  listNeonOwnerAdmins: vi.fn(),
  listNeonOwnerAudit: vi.fn(),
  appointNeonAdmin: vi.fn(),
  revokeNeonAdmin: vi.fn(),
}));

vi.mock("@/lib/neon-admin", () => api);
vi.mock("@/lib/neon-orders", () => ({ listNeonAdminOrders: vi.fn() }));

let container: HTMLDivElement;
let root: Root;

const category = {
  id: "cat-coffee",
  name: "ကော်ဖီဆိုင်",
  icon: "coffee",
  color: "mint",
  photoUrl: null,
  sortOrder: 1,
  isActive: true,
  isVisible: true,
} satisfies NeonAdminCategory;


const shop = {
  id: "shop-1",
  ownerUserId: "owner-1",
  wardId: "ward-1",
  categoryId: "cat-1",
  name: "ရွှေစားဖွယ်",
  description: "မြန်မာအစားအစာ",
  phone: "09123456789",
  address: "မြို့မလမ်း",
  landmark: "နာရီစင်အနီး",
  prepMinutes: 20,
  minOrderMmk: 5000,
  isOpen: true,
  isSuspended: false,
  suspendReason: null,
  approvalStatus: "pending",
  rejectionReason: null,
  appliedAt: "2026-12-28T10:00:00.000Z",
  reviewedAt: null,
} satisfies NeonAdminShop;

function buttonByText(label: string): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll("button"))
    .find((candidate) => candidate.textContent?.trim() === label);
  if (!button) throw new Error(`Button not found: ${label}`);
  return button;
}

async function click(element: HTMLElement) {
  await act(async () => {
    element.click();
    await Promise.resolve();
  });
}

async function setInputValue(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
}

async function openShops() {
  await click(container.querySelector('[data-testid="neon-admin-tab-shops"]') as HTMLButtonElement);
}

async function openCategories() {
  await click(container.querySelector('[data-testid="neon-admin-tab-categories"]') as HTMLButtonElement);
}

async function openCategoryCreate() {
  await click(buttonByText("＋ အသစ်ထည့်ရန်"));
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  for (const method of [
    "assignNeonAdminRider", "createNeonAdminCategory", "createNeonAdminWard",
    "deleteNeonAdminCategory", "deleteNeonAdminWard", "getNeonAdminSettlement",
    "markNeonAdminSettlement", "reviewNeonAdminShop", "updateNeonAdminCategory", "uploadNeonAdminCategoryImage",
    "updateNeonAdminWard", "unassignNeonAdminRider", "appointNeonAdmin", "revokeNeonAdmin",
  ] as const) api[method].mockResolvedValue(undefined);

  api.listNeonAdminCategories.mockResolvedValue([]);
  api.listNeonAdminRiders.mockResolvedValue([]);
  api.listNeonAdminShops.mockResolvedValue([]);
  api.listNeonAdminWards.mockResolvedValue([]);
  api.listNeonOwnerAdmins.mockResolvedValue([]);
  api.listNeonOwnerAudit.mockResolvedValue([]);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

async function renderAdmin() {
  await act(async () => {
    root.render(
      <NeonAdmin
        state={seedState()}
        setState={vi.fn()}
        showToast={vi.fn()}
      />,
    );
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("Neon Admin category editor DOM interactions", () => {

  it("shows compact shop results and opens a separate detail screen for moderation", async () => {
    api.listNeonAdminShops.mockResolvedValue([shop]);
    await renderAdmin();
    await openShops();

    expect(container.textContent).toContain("ရွှေစားဖွယ်");
    expect(container.textContent).toContain("အသေးစိတ် ကြည့်ရန်");
    expect(container.textContent).not.toContain("မြန်မာအစားအစာ");

    await click(buttonByText("အသေးစိတ် ကြည့်ရန်"));
    expect(container.textContent).toContain("ဆိုင်အသေးစိတ်");
    expect(container.textContent).toContain("မြန်မာအစားအစာ");
    expect(container.textContent).toContain("နာရီစင်အနီး");
    expect(container.textContent).toContain("အတည်ပြုမည်");

    await click(buttonByText("← စာရင်းသို့"));
    expect(container.textContent).toContain("အသေးစိတ် ကြည့်ရန်");
    expect(container.textContent).not.toContain("မြန်မာအစားအစာ");
  });


  it("selects icon and color with accessible pressed states and submits the chosen values", async () => {
    await renderAdmin();
    await openCategories();
    await openCategoryCreate();

    const nameInput = container.querySelector(
      'input[placeholder="ဥပမာ - မြန်မာစာ၊ အကင်၊ ကော်ဖီ"]',
    ) as HTMLInputElement;
    await setInputValue(nameInput, "  ပင်လယ်စာ  ");

    const iconButton = Array.from(container.querySelectorAll("fieldset")[0].querySelectorAll("button"))
      .find((candidate) => candidate.textContent?.includes("ပင်လယ်စာ")) as HTMLButtonElement;
    const colorButton = Array.from(container.querySelectorAll("fieldset")[1].querySelectorAll("button"))
      .find((candidate) => candidate.textContent?.includes("အပြာ")) as HTMLButtonElement;

    expect(iconButton.type).toBe("button");
    expect(colorButton.type).toBe("button");
    await click(iconButton);
    await click(colorButton);
    expect(iconButton.getAttribute("aria-pressed")).toBe("true");
    expect(colorButton.getAttribute("aria-pressed")).toBe("true");

    await click(buttonByText("ထည့်မည်"));
    expect(api.createNeonAdminCategory).toHaveBeenCalledWith({
      name: "ပင်လယ်စာ",
      icon: "seafood",
      color: "sky",
      photoUrl: null,
    });
  });

  it("uploads a custom image before creating a category", async () => {
    api.uploadNeonAdminCategoryImage.mockResolvedValue({
      photoUrl: "https://storage.example.test/smh-category-images/categories/11111111-1111-4111-8111-111111111111.png",
      objectKey: "categories/11111111-1111-4111-8111-111111111111.png", sizeBytes: 128,
    });
    await renderAdmin();
    await openCategories();
    await openCategoryCreate();
    const nameInput = container.querySelector('input[placeholder="ဥပမာ - မြန်မာစာ၊ အကင်၊ ကော်ဖီ"]') as HTMLInputElement;
    await setInputValue(nameInput, "အချိုပွဲ");
    const file = new File([new Uint8Array([1, 2, 3])], "dessert.png", { type: "image/png" });
    const picker = container.querySelector("#category-image-upload") as HTMLInputElement;
    await act(async () => {
      Object.defineProperty(picker, "files", { configurable: true, value: [file] });
      picker.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    await click(buttonByText("ထည့်မည်"));
    expect(api.uploadNeonAdminCategoryImage).toHaveBeenCalledWith(file);
    expect(api.createNeonAdminCategory).toHaveBeenCalledWith(expect.objectContaining({
      name: "အချိုပွဲ",
      photoUrl: "https://storage.example.test/smh-category-images/categories/11111111-1111-4111-8111-111111111111.png",
    }));
  });

  it("renders the persisted custom category image as a circular list thumbnail", async () => {
    const photoUrl = "https://storage.example.test/smh-category-images/categories/11111111-1111-4111-8111-111111111111.png";
    api.listNeonAdminCategories.mockResolvedValue([{ ...category, photoUrl }]);
    await renderAdmin();
    await openCategories();

    const image = container.querySelector('img[alt="ကော်ဖီဆိုင် ပုံ"]') as HTMLImageElement | null;
    expect(image).not.toBeNull();
    expect(image?.getAttribute("src")).toBe(photoUrl);
    expect(image?.className).toContain("rounded-full");
    expect(image?.className).toContain("object-cover");
  });

  it("prefills the existing values, saves an edit, and sends the normalized update payload", async () => {
    api.listNeonAdminCategories.mockResolvedValue([category]);
    await renderAdmin();
    await openCategories();
    await click(buttonByText("ပြင်ဆင်ရန်"));

    const nameInput = container.querySelector(
      'input[placeholder="ဥပမာ - မြန်မာစာ၊ အကင်၊ ကော်ဖီ"]',
    ) as HTMLInputElement;
    expect(nameInput.value).toBe("ကော်ဖီဆိုင်");
    expect(Array.from(container.querySelectorAll("fieldset")[0].querySelectorAll("button"))
      .find((candidate) => candidate.textContent?.includes("ကော်ဖီ"))?.getAttribute("aria-pressed")).toBe("true");
    expect(Array.from(container.querySelectorAll("fieldset")[1].querySelectorAll("button"))
      .find((candidate) => candidate.textContent?.includes("ပူဒီနာ"))?.getAttribute("aria-pressed")).toBe("true");

    await setInputValue(nameInput, "ကော်ဖီနှင့် မုန့်");
    await click(buttonByText("ပြင်ဆင်မှု သိမ်းမည်"));
    expect(api.updateNeonAdminCategory).toHaveBeenCalledWith("cat-coffee", {
      name: "ကော်ဖီနှင့် မုန့်",
      icon: "coffee",
      color: "mint",
      photoUrl: null,
    });
  });

  it("cancels edit mode and resets the draft without making an API write", async () => {
    api.listNeonAdminCategories.mockResolvedValue([category]);
    await renderAdmin();
    await openCategories();
    await click(buttonByText("ပြင်ဆင်ရန်"));
    await click(buttonByText("မလုပ်တော့"));

    expect(container.textContent).toContain("အမျိုးအစားစာရင်း");
    expect(container.querySelector(
      'input[placeholder="ဥပမာ - မြန်မာစာ၊ အကင်၊ ကော်ဖီ"]',
    )).toBeNull();
    await openCategoryCreate();
    expect(container.textContent).toContain("အမျိုးအစား အသစ်ထည့်ရန်");
    expect((container.querySelector(
      'input[placeholder="ဥပမာ - မြန်မာစာ၊ အကင်၊ ကော်ဖီ"]',
    ) as HTMLInputElement).value).toBe("");
    expect(api.updateNeonAdminCategory).not.toHaveBeenCalled();
    expect(api.createNeonAdminCategory).not.toHaveBeenCalled();
  });

  it("keeps picker controls keyboard-focusable native buttons with explicit selection semantics", async () => {
    await renderAdmin();
    await openCategories();
    await openCategoryCreate();

    const iconButton = container.querySelector("fieldset button") as HTMLButtonElement;
    iconButton.focus();
    expect(document.activeElement).toBe(iconButton);
    expect(iconButton.type).toBe("button");
    expect(iconButton.hasAttribute("aria-pressed")).toBe(true);
    expect(iconButton.className).toContain("min-h-[68px]");
  });

  it("opens a separate Ward create screen and persists the validated values", async () => {
    await renderAdmin();
    await click(container.querySelector('[data-testid="neon-admin-tab-wards"]') as HTMLButtonElement);
    await click(buttonByText("＋ ရပ်ကွက်အသစ်"));

    expect(container.textContent).toContain("ရပ်ကွက် အသစ်ထည့်ရန်");
    const name = container.querySelector('input[placeholder="ရပ်ကွက်အမည်"]') as HTMLInputElement;
    const fee = container.querySelector('input[placeholder="ပို့ခ (ကျပ်)"]') as HTMLInputElement;
    const minutes = container.querySelector('input[placeholder="မိနစ်"]') as HTMLInputElement;
    await setInputValue(name, "ရပ်ကွက် စမ်းသပ်");
    await setInputValue(fee, "1800");
    await setInputValue(minutes, "25");
    await click(buttonByText("သိမ်းမည်"));

    expect(api.createNeonAdminWard).toHaveBeenCalledWith({
      name: "ရပ်ကွက် စမ်းသပ်",
      deliveryFeeMmk: 1800,
      deliveryMinutes: 25,
    });
    expect(container.textContent).toContain("ရပ်ကွက်စာရင်း");
  });

  it("prefills Ward edit values and blocks an empty delivery fee", async () => {
    api.listNeonAdminWards.mockResolvedValue([{
      id: "ward-test",
      name: "ရပ်ကွက် စမ်းသပ်",
      deliveryFeeMmk: 1500,
      deliveryMinutes: 20,
      sortOrder: 0,
      isActive: true,
    }]);
    await renderAdmin();
    await click(container.querySelector('[data-testid="neon-admin-tab-wards"]') as HTMLButtonElement);
    await click(buttonByText("ပြင်ဆင်ရန်"));

    expect((container.querySelector('input[placeholder="ရပ်ကွက်အမည်"]') as HTMLInputElement).value).toBe("ရပ်ကွက် စမ်းသပ်");
    const fee = container.querySelector('input[placeholder="ပို့ခ (ကျပ်)"]') as HTMLInputElement;
    expect(fee.value).toBe("1500");
    await setInputValue(fee, "");
    const save = buttonByText("ပြင်ဆင်မှု သိမ်းမည်");
    expect(save.disabled).toBe(true);
    expect(api.updateNeonAdminWard).not.toHaveBeenCalled();
    await click(buttonByText("← စာရင်းသို့"));
    expect(container.textContent).toContain("ရပ်ကွက်စာရင်း");
    expect(container.querySelector('input[placeholder="ရပ်ကွက်အမည်"]')).toBeNull();
  });

});
