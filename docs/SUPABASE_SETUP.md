# Supabase ချိတ်နည်း — ရွှေမိုင်းဆတ်

ဒီလမ်းညွှန်အတိုင်း လုပ်လိုက်ရင် app က စက်တစ်လုံးတည်းထဲမှာ
အလုပ်လုပ်တဲ့ နမူနာ (demo) mode ကနေ **စက်အချင်းချင်း တကယ်
အလုပ်လုပ်တဲ့** အခြေအနေ ဖြစ်သွားပါမယ်။ Customer ဖုန်းက order က
ဆိုင်ရှင်ဖုန်းမှာ ချက်ချင်း ပေါ်လာပါမယ်။

အချိန် ၁၀ မိနစ်လောက်ပဲ ကြာပါတယ်။ ကွန်ပျူတာ/laptop နဲ့ လုပ်တာ
ပိုလွယ်ပါတယ်။

---

## အဆင့် ၁ — Supabase project ဖန်တီးပါ

1. [supabase.com](https://supabase.com) ကို သွားပြီး **Start your project** နှိပ်ပါ။
2. GitHub အကောင့် (သို့မဟုတ် email) နဲ့ ဝင်ပါ။
3. **New project** နှိပ်ပါ။
4. ဖြည့်ရမှာတွေ:
   - **Name**: `shwe-moung-hsat`
   - **Database Password**: အားကောင်းတဲ့ password တစ်ခု ထားပြီး
     မှတ်ထားပါ (app ထဲ ထည့်စရာ မလိုပါဘူး)။
   - **Region**: **Southeast Asia (Singapore)** ရွေးပါ — မြန်မာနဲ့
     အနီးဆုံးမို့ အမြန်ဆုံးပါ။
   - **Plan**: **Free** ရွေးပါ။
5. **Create new project** နှိပ်ပြီး ၁–၂ မိနစ် စောင့်ပါ။

## အဆင့် ၂ — Database ဖန်တီးပါ (SQL တစ်ခါ run ရုံပဲ)

1. ဘယ်ဘက် menu မှာ **SQL Editor** ကို နှိပ်ပါ။
2. **New query** နှိပ်ပါ။
3. ဒီ repo ထဲက [`supabase/schema.sql`](../supabase/schema.sql) ဖိုင်
   တစ်ခုလုံးကို copy လုပ်ပြီး paste လုပ်ပါ။
4. **Run** နှိပ်ပါ။ အောက်မှာ "Success" လို့ ပေါ်ရင် ရပါပြီ။

ဒီ SQL တစ်ခုတည်းက table တွေ၊ လုံခြုံရေး policy (RLS) တွေ၊
realtime၊ menu ပုံတွေအတွက် storage bucket နဲ့ နမူနာ
ဆိုင်/menu/rider တွေအထိ အကုန် ဖန်တီးပေးပါတယ်။

> နမူနာ data မလိုချင်ရင် SQL မလ run ခင် အပိုင်း ၇ (နမူနာ data)
> ကို ဖျက်လိုက်ပါ။ နောက်မှ Admin အပိုင်းကနေ ဖျက်လို့လည်း ရပါတယ်။

## အဆင့် ၃ — URL နဲ့ key ကို app ထဲ ထည့်ပါ

1. Supabase dashboard ဘယ်ဘက်အောက်မှာ **Settings** (ဂီယာပုံ) →
   **API** ကို သွားပါ။
2. ဒီနှစ်ခုကို copy လုပ်ပါ:
   - **Project URL** (ဥပမာ `https://abcdefgh.supabase.co`)
   - **anon / publishable key** (`eyJ...` နဲ့ စတဲ့ ရှည်ရှည်ကြီး)
3. Repo ထဲက [`lib/supabase-config.ts`](../lib/supabase-config.ts)
   ဖိုင်ကိုဖွင့်ပြီး ဒီနှစ်ကြောင်းမှာ ဖြည့်ပါ:

   ```ts
   export const SUPABASE_URL = "https://abcdefgh.supabase.co";
   export const SUPABASE_ANON_KEY = "eyJ... (ကိုယ့် anon key)";
   ```

4. သိမ်းပြီး deploy လုပ်ပါ (PR merge လုပ်လိုက်ရင် GitHub Pages က
   အလိုအလျောက် update ဖြစ်ပါတယ်)။

> ⚠️ **service_role key ကို လုံးဝ မထည့်ပါနဲ့။** အဲဒီ key က
> database တစ်ခုလုံးကို ဖွင့်ပေးတဲ့ key ပါ။ anon/publishable key
> ကတော့ လူမြင်ခံရတဲ့ key ဖြစ်ပြီး data ကို RLS policy တွေက
> ကာကွယ်ပေးထားပါတယ်။

## အဆင့် ၄ — ကိုယ့်ကိုယ်ကို Admin လုပ်ပါ

1. Deploy ပြီးတဲ့ app ကို ဖွင့်ပြီး **အကောင့်ဖွင့်ရန်** နဲ့ ကိုယ့်
   email နဲ့ အကောင့်ဖွင့်ပါ။ (အကောင့်အသစ်တိုင်း customer အဖြစ်
   စပါတယ် — ဘယ်သူမှ ကိုယ့်ဘာသာ admin လုပ်လို့မရအောင်
   ပိတ်ထားပါတယ်။)
2. Supabase dashboard → **SQL Editor** → New query မှာ အောက်က
   SQL ကို ကိုယ့် email ပြောင်းပြီး run ပါ:

   ```sql
   update public.profiles
      set role = 'admin'
    where id = (select id from auth.users where email = 'ကိုယ့်-email@example.com');
   ```

3. App ကို refresh လုပ်လိုက်ရင် စီမံခန့်ခွဲ (Admin) tab ပေါ်လာပါမယ်။
   Admin → မြို့/ရပ် ထဲမှာ "Supabase ချိတ်ထားပြီ" လို့ ပြနေရင်
   အောင်မြင်ပါပြီ။

## အဆင့် ၅ — ဆိုင်ရှင်နဲ့ Rider အကောင့်တွေ ပြောင်းပေးပါ

ဆိုင်ရှင်/rider ဖြစ်မယ့်သူက အရင် app မှာ အကောင့်ဖွင့်ရပါမယ်။
ပြီးရင် Admin က SQL Editor မှာ ဒီလိုပြောင်းပေးပါ။

**ဆိုင်ရှင်** (ဆိုင်နာမည်နဲ့ ချိတ်ပေးတာ):

```sql
update public.shops
   set owner_id = (select id from auth.users where email = 'ဆိုင်ရှင်-email@example.com')
 where id = 'shop-shwe';   -- ဆိုင်ရဲ့ id (ဆိုင်အသစ်ဆိုရင် Admin က ဖွင့်ပေးပြီး id ကြည့်ပါ)

update public.profiles
   set role = 'shop_owner', shop_id = 'shop-shwe'
 where id = (select id from auth.users where email = 'ဆိုင်ရှင်-email@example.com');
```

**Rider** (Admin → Rider မှာ rider အရင် ထည့်ထားရပါမယ်):

```sql
update public.riders
   set user_id = (select id from auth.users where email = 'rider-email@example.com')
 where id = 'rider-demo-1';   -- rider ရဲ့ id

update public.profiles
   set role = 'rider', rider_id = 'rider-demo-1'
 where id = (select id from auth.users where email = 'rider-email@example.com');
```

ပြောင်းပြီးရင် အဲဒီသူက app ကို refresh လုပ်လိုက်တာနဲ့ သူ့ role နဲ့
ဆိုင်တဲ့ tab တွေ ပေါ်လာပါမယ်။

> ဆိုင်/rider id ကို မသိရင် Supabase dashboard → **Table Editor** →
> `shops` / `riders` table မှာ ကြည့်လို့ရပါတယ်။

## အဆင့် ၆ — ဖုန်းနှစ်လုံးနဲ့ စမ်းပါ

1. **ဖုန်း A (customer)**: အကောင့်ဖွင့် → ဆိုင်ရွေး → ပစ္စည်းထည့် →
   order တင်ပါ။
2. **ဖုန်း B (ဆိုင်ရှင်)**: ဆိုင်ရှင် အကောင့်နဲ့ ဝင်ထားရင် order က
   ချက်ချင်း ပေါ်လာရပါမယ် → လက်ခံ → ပြင်ဆင်နေ → အသင့်ဖြစ်ပြီ။
   ဖုန်း A မှာ timeline လိုက်ပြောင်းတာ မြင်ရပါမယ်။
3. **Admin**: order ကို rider ပေးပါ။
4. **ဖုန်း C (rider)**: Rider အပိုင်းမှာ order ပေါ်လာပြီး
   ဆိုင်မှာယူပြီး → ပို့ပြီး (COD ကောက်ငွေ အတည်ပြု) လုပ်ပါ။
5. Customer timeline မှာ "ပို့ပြီးပြီ" ဖြစ်သွားပြီး Admin →
   ငွေရှင်းမှာ ကိန်းတွေ ပေါ်လာရပါမယ်။

---

## မှတ်ချက်များ

- **Email အတည်ပြုမှု**: Supabase default က အကောင့်ဖွင့်ရင် email
  ထဲ အတည်ပြု link ပို့ပါတယ်။ စမ်းသပ်ချိန်မှာ နှောင့်ယှက်ရင်
  dashboard → **Authentication → Sign In / Providers → Email** မှာ
  "Confirm email" ကို ပိတ်ထားလို့ရပါတယ်။ တကယ်သုံးတဲ့အခါ
  ပြန်ဖွင့်ထားတာ ပိုကောင်းပါတယ်။
- **Menu ပုံတွေ**: ဆိုင်ရှင် တင်တဲ့ပုံတွေက `menu-photos` storage
  bucket ထဲ တက်သွားပြီး စက်တိုင်းမှာ ပေါ်ပါတယ်။
- **Order အလိုအလျောက် ပယ်တာ**: ဆိုင်က သတ်မှတ်မိနစ်အတွင်း
  မလက်ခံရင် app ဖွင့်ထားတဲ့ စက်က ပယ်ပေးပါတယ်။ Server ဘက်က
  အမြဲတမ်း run စေချင်ရင် schema.sql အပိုင်း ၈ က pg_cron ကို
  ဖွင့်ပါ။
- **Free plan ကန့်သတ်ချက်**: Supabase free project က ၁ ပတ်
  မသုံးရင် pause ဖြစ်တတ်ပါတယ် — dashboard မှာ တစ်ချက်နှိပ်
  ပြန်ဖွင့်လို့ရပါတယ်။ ဆိုင်အများကြီးနဲ့ တကယ်သုံးတဲ့အခါ Pro plan
  စဉ်းစားပါ။
- Config ကို ပြန်ဗလာလုပ်လိုက်ရင် app က နမူနာ (demo) mode ကို
  ပြန်ရောက်သွားပါမယ် — data မပျက်ပါဘူး။
