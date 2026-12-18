# ရွှေမိုင်းဆတ် — Shwe Mong Hsat

မိုင်းဆတ် (Mong Hsat) မြို့အတွက် food-delivery service။ GitHub repo နာမည်ကတော့ `Shwe-moung-Hsat` အတိုင်း ထားပါတယ်။

မိုင်းဆတ်မြို့တစ်မြို့လုံးက ဆိုင်အများကြီးကို ရပ်ကွက်အလိုက် service ပေးမယ့် food-delivery platform။
ဆိုင်ရှင်တွေက ကိုယ့် menu ကိုယ်တင်ပြီး၊ customer မှာတဲ့အခါ မိမိဝန်ထမ်း rider တွေက
သတ်မှတ်အချိန်အတွင်း ပို့ပေးမယ့် စနစ်ပါ။

## Milestone 1 (အခုအဆင့်)

- ရပ်ကွက် ရွေးတာ၊ ပို့ဆောင်ခနဲ့ ပို့ဆောင်ချိန် ပြတာ
- ဆိုင်စာရင်း (ရပ်ကွက် / အမျိုးအစား / ရှာဖွေမှုနဲ့ စစ်ထုတ်လို့ရ)
- ဆိုင် menu ကြည့်တာ၊ ကုန်ပြီ/ဆိုင်ပိတ်ထား အခြေအနေ
- ခြင်း (cart) — ဆိုင်တစ်ဆိုင်တည်းကပဲ ထည့်လို့ရ၊ စုစုပေါင်း + ပို့ဆောင်ခ + ခန့်မှန်းရောက်ချိန်
- ဆိုင်ရှင် အပိုင်း — ဆိုင်ဖွင့်/ပြင်၊ menu တင်/ပြင်/ဖျက်၊ ပုံတင်၊ ကုန်ပြီ မှတ်တာ
- စီမံခန့်ခွဲမှု — မြို့နာမည်၊ ရပ်ကွက် ထည့်/ပြင်/ဖျက် (ဆိုင်ရှိနေတဲ့ ရပ်ကွက် ဖျက်လို့မရ)

**မပါသေးတာ (Milestone 2–3):** order တင်တာ၊ ဆိုင်လက်ခံတာ၊ rider ပို့ဆောင်တာ၊
order tracking၊ ငွေရှင်းတမ်း။ မရသေးတဲ့ ခလုတ်တွေကို မပြထားပါ။

## အချက်အလက် သိမ်းပုံ (အမှန်အတိုင်း)

Supabase project မရှိသေးတဲ့အတွက် Milestone 1 မှာ အချက်အလက်တွေက
**သုံးနေတဲ့ ဖုန်း/စက်ထဲမှာပဲ (localStorage) သိမ်းထားပါတယ်**။ ပြန်ဖွင့်ရင်
ဆက်ရှိနေပေမယ့် တခြားစက်နဲ့ sync မဖြစ်ပါ။ နမူနာ (demo) ရပ်ကွက်/ဆိုင်/menu
တွေ ထည့်ထားပြီး "နမူနာ" လို့ မှတ်ထားပါတယ် — အကုန် ပြင်/ဖျက်လို့ရပါတယ်။

Supabase ချိတ်တဲ့အခါ `supabase/schema.sql` ကို သုံးပြီး `lib/store.ts` ရဲ့
repository ကိုပဲ လဲရမှာပါ။ `.env.example` ကို ကြည့်ပါ။

## Run

```bash
npm install
npm run dev     # development
npm test        # unit tests
npm run build   # production build
```

Stack: Next.js + React + Tailwind CSS၊ မြန်မာဘာသာ အရင်ဆုံး၊ ဖုန်းအဓိက၊ PWA manifest ပါပါတယ်။

## GitHub Pages မှာ ကြည့်ရန်

ဒီ app ကို GitHub Pages နဲ့ deploy လုပ်ပါတယ် (Vercel မသုံးပါ)။
Live URL: https://sangfa727-sketch.github.io/Shwe-moung-Hsat/

ပထမဆုံးအကြိမ်မှာ repo ပိုင်ရှင်က တစ်ခါပဲ သတ်မှတ်ရပါမယ်:
**Settings → Pages → Build and deployment → Source: GitHub Actions**

ပြီးရင် deploy လုပ်ဖို့: **Actions → Deploy to GitHub Pages → Run workflow**
(branch: `main`)။ `main` ထဲ push/merge လုပ်တိုင်းလည်း အလိုအလျောက် deploy ဖြစ်ပါတယ်။

Local မှာ Pages ပုံစံအတိုင်း စမ်းချင်ရင် `npm run build:pages` လို့ run ပြီး
`out/` folder ကို `/Shwe-moung-Hsat/` subpath အောက်မှာ serve လုပ်ကြည့်ပါ။
ပုံမှန် `npm run dev` ကတော့ root (`/`) မှာပဲ အလုပ်လုပ်ပါတယ်။
