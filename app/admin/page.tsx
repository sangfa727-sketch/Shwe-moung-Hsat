export default function AdminAppPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-xl items-center justify-center px-5 py-10">
      <section
        className="w-full rounded-3xl border border-amber-200 bg-white p-6 text-center shadow-sm"
        aria-labelledby="admin-access-title"
        data-testid="admin-access-locked"
      >
        <p className="text-sm font-bold tracking-wide text-amber-700">INTERNAL ADMIN</p>
        <h1 id="admin-access-title" className="mt-3 text-2xl font-extrabold text-slate-900">
          Admin App ကို ယာယီပိတ်ထားသည်
        </h1>
        <p className="mt-3 text-sm leading-7 text-slate-600">
          Admin အကောင့်အတည်ပြုခြင်း၊ Super Admin provisioning၊ server-side
          permission စစ်ဆေးခြင်းနှင့် database tenant isolation များ
          အပြည့်အဝပြီးစီးသည်အထိ စီမံခန့်ခွဲမှုလုပ်ဆောင်ချက်များကို မဖွင့်သေးပါ။
        </p>
        <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-xs font-semibold leading-6 text-amber-900">
          ဤစာမျက်နှာသည် ဝင်ခွင့်အတည်ပြုချက် မဟုတ်ပါ။ UI route တစ်ခုတည်းဖြင့်
          Admin ခွင့်ပြုချက် မရရှိနိုင်ပါ။
        </p>
      </section>
    </main>
  );
}
