/**
 * =====================================================================
 *  Supabase ချိတ်ရန် — ဒီနေရာတစ်ခုတည်းမှာပဲ ဖြည့်ရပါမယ်
 * =====================================================================
 *
 *  1. supabase.com မှာ project အသစ် ဖန်တီးပါ (region: Singapore)
 *  2. SQL Editor မှာ supabase/schema.sql တစ်ခုလုံး paste လုပ်ပြီး Run ပါ
 *  3. Dashboard → Settings → API ကနေ:
 *       - "Project URL" ကို အောက်က SUPABASE_URL နေရာမှာ ထည့်ပါ
 *       - "anon / publishable key" ကို SUPABASE_ANON_KEY နေရာမှာ ထည့်ပါ
 *  4. ပြီးရင် merge/deploy လုပ်လိုက်တာနဲ့ app က စက်အချင်းချင်း
 *     တကယ် အလုပ်လုပ်ပါပြီ။
 *
 *  အသေးစိတ်အဆင့်တွေကို docs/SUPABASE_SETUP.md မှာ ကြည့်ပါ။
 *
 *  ⚠️ service_role key ကို ဒီထဲ လုံးဝ မထည့်ပါနဲ့။
 *     anon/publishable key ကတော့ လူမြင်ခံရတဲ့ key ဖြစ်ပြီး
 *     data ကို database ရဲ့ RLS policy တွေက ကာကွယ်ပေးပါတယ်။
 *
 *  ဒီနှစ်ခု ဗလာဖြစ်နေသရွေ့ app က နမူနာ (demo) mode နဲ့
 *  စက်တစ်လုံးတည်းထဲမှာပဲ အလုပ်လုပ်နေပါမယ်။
 */
export const SUPABASE_URL = "";
export const SUPABASE_ANON_KEY = "";

/** Env override (local dev အတွက်) — config file က အဓိကလမ်းကြောင်းပါ။ */
export function supabaseConfig(): { url: string; anonKey: string } {
  const envUrl =
    typeof process !== "undefined" ? process.env.NEXT_PUBLIC_SUPABASE_URL : undefined;
  const envKey =
    typeof process !== "undefined" ? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY : undefined;
  return {
    url: (envUrl || SUPABASE_URL).trim(),
    anonKey: (envKey || SUPABASE_ANON_KEY).trim(),
  };
}

export function isSupabaseConfigured(
  cfg: { url: string; anonKey: string } = supabaseConfig(),
): boolean {
  return /^https:\/\/.+\.supabase\.co\/?$/.test(cfg.url) && cfg.anonKey.length > 20;
}
