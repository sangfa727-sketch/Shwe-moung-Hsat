# Big Big — Backend Deploy (အဆင့်လိုက်)

> ရည်ရွယ်ချက်: Neon Development branch မှာ migration apply + Function deploy လုပ်ပြီး
> health/catalogue အစစ် အလုပ်လုပ်တာ စစ်ဖို့။ Production မဟုတ်သေးပါ။
> Secret တန်ဖိုးတွေကို chat/PR/doc ထဲ လုံးဝ မထည့်ပါနဲ့ — နာမည်တွေပဲ ဒီမှာ ရေးထားတယ်။

## အဆင့် ၁ — GitHub Secrets ထည့်ပါ (သင်ကိုယ်တိုင်)

Repo → **Settings → Secrets and variables → Actions → New repository secret**
ဒီ ၃ ခု ထည့်ပါ (တန်ဖိုးက Neon/Upstash dashboard က ကူးပါ):

| Secret နာမည် | ဘယ်ကရမလဲ |
|---|---|
| `NEON_API_KEY` | Neon Console → Account settings → API keys |
| `UPSTASH_REDIS_REST_URL` | Upstash Console → Redis database → REST API |
| `UPSTASH_REDIS_REST_TOKEN` | အတူတူ (REST token) |

Migration အတွက် `DATABASE_URL` က GitHub secret မဟုတ်ဘဲ
local terminal env အဖြစ်ပဲ သုံးပါ (အဆင့် ၃)။

## အဆင့် ၂ — Deploy workflow file ကိုယ်တိုင် ထည့်ပါ (သင်ကိုယ်တိုင်)

Muse GitHub App မှာ workflows permission မရှိလို့ ဒီ file ကို သင်ကိုယ်တိုင်
GitHub web မှာ ဖန်တီးရမယ်: **Add file → Create new file** →
နာမည် `.github/workflows/deploy-neon-development.yml` →
အောက်က content အတိအကျ ကူးထည့် → Commit။

ဒီ workflow က manual dispatch ပဲ၊ exact commit အတွက် CI success ရှိမှ deploy လုပ်ပြီး
health + catalogue endpoint ကို အလိုအလျောက် စစ်ပေးတယ်။

```yaml
name: Deploy Neon Development Function

on:
  # Deployment is deliberately manual. Merging code must never deploy a Function implicitly.
  workflow_dispatch:

permissions:
  contents: read
  actions: read

concurrency:
  group: neon-development-deploy
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - name: Require successful CI for this exact commit
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          set -euo pipefail
          count="$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?head_sha=$GITHUB_SHA&event=push&status=success&per_page=100" --jq "[.workflow_runs[] | select(.head_sha == \"$GITHUB_SHA\" and .conclusion == \"success\")] | length")"
          if [ "$count" -lt 1 ]; then
            echo "No successful push CI run exists for exact SHA $GITHUB_SHA"
            exit 1
          fi
          echo "Exact-SHA CI verification passed: $GITHUB_SHA"
      - name: Checkout the exact manually selected commit
        uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2
        with:
          ref: ${{ github.sha }}
          persist-credentials: false
      - name: Set up Node
        uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0
        with:
          node-version: 22
      - name: Install locked Neon Function dependencies
        run: npm ci --prefix backend/neon-function
      - name: Bundle Neon Function for Node 24
        run: |
          set -euo pipefail
          mkdir -p backend/neon-function/dist
          npx --prefix backend/neon-function esbuild backend/neon-function/index.mjs --bundle --platform=node --target=node24 --format=esm --banner:js="import{createRequire as ___cr}from'module';import{fileURLToPath as ___f}from'url';import{dirname as ___d}from'path';const require=___cr(import.meta.url);const __filename=___f(import.meta.url);const __dirname=___d(__filename);" --outfile=backend/neon-function/dist/index.mjs
      - name: Deploy to Neon Development branch
        env:
          NEON_API_KEY: ${{ secrets.NEON_API_KEY }}
          UPSTASH_REDIS_REST_URL: ${{ secrets.UPSTASH_REDIS_REST_URL }}
          UPSTASH_REDIS_REST_TOKEN: ${{ secrets.UPSTASH_REDIS_REST_TOKEN }}
        run: |
          set -euo pipefail
          test -n "$NEON_API_KEY"
          test -n "$UPSTASH_REDIS_REST_URL"
          test -n "$UPSTASH_REDIS_REST_TOKEN"
          npx --yes neon@9.22.2 functions deploy smhapi --src backend/neon-function/dist/index.mjs --no-bundle --project-id steep-hill-42532956 --branch br-cool-grass-bid0kcxw --env "UPSTASH_REDIS_REST_URL=$UPSTASH_REDIS_REST_URL" --env "UPSTASH_REDIS_REST_TOKEN=$UPSTASH_REDIS_REST_TOKEN" --wait
      - name: Verify deployed API
        env:
          NEON_API_URL: https://br-cool-grass-bid0kcxw-smhapi.compute.c-5.ap-southeast-1.aws.neon.tech
        run: |
          set -euo pipefail
          health="$(curl --silent --show-error --fail "$NEON_API_URL/health")"
          printf '%s' "$health" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s);if(v.ok!==true||v.database!=="connected")process.exit(1);console.log("health: ok; database: connected")})'
          unauth_status="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' "$NEON_API_URL/v1/me")"
          test "$unauth_status" = "401"
          invalid_status="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' -H 'Authorization: Bearer invalid-token' "$NEON_API_URL/v1/me")"
          test "$invalid_status" = "401"
          denied_origin_status="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' -X OPTIONS -H 'Origin: https://evil.example' -H 'Access-Control-Request-Method: GET' "$NEON_API_URL/v1/me")"
          test "$denied_origin_status" = "403"
          catalogue_status="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' "$NEON_API_URL/v1/catalogue/wards")"
          test "$catalogue_status" = "200"
          echo "unauthenticated: 401; malformed JWT: 401; disallowed CORS origin: 403; catalogue wards: 200"
```

## အဆင့် ၃ — Migration apply (Development branch အရင်)

⚠️ **Production branch မှာ အရင် မလုပ်ပါနဲ့။** Development branch မှာ စမ်းပြီးမှ production စဉ်းစားပါ။
Neon branch က copy-on-write မို့ apply မလုပ်ခင် branch snapshot/restore point ရှိမရှိ စစ်ပါ (backup)။

Local terminal မှာ (repo root):

```bash
npm ci --prefix backend/neon-function   # pg driver အတွက်
npm run migrations:check                # source 0001–0011 စစ်
node scripts/run-migrations.mjs         # dry-run: SOURCE list ပဲ ပြမယ်
```

Development branch ရဲ့ connection string ကို env အဖြစ်ထား (chat ထဲ မပို့ပါနဲ့):

```bash
export DATABASE_URL='<Neon Development branch connection string>'
node scripts/run-migrations.mjs                     # plan: Applied/Pending ပြမယ်၊ မပြောင်းသေး
node scripts/run-migrations.mjs --apply             # အစဉ်လိုက် 0001→0011 apply
```

- Migration တစ်ခုချင်း transaction နဲ့ run တယ်၊ fail ရင် အဲဒီတစ်ခု rollback ဖြစ်ပြီး ရပ်မယ်။
- History/checksum drift တွေ့ရင် runner က ရပ်မယ် — အတင်းမကျော်ပါနဲ့၊ error ကို မှတ်ပြီး ပြန်ပြောပါ။
- Legacy history (checksum မရှိ) ဆိုရင် runner ညွှန်တဲ့အတိုင်း `--target-version=5` အရင်
  `--apply --adopt-checksums` နဲ့ baseline လုပ်ပြီးမှ ကျန်တာ ဆက် apply ပါ။

## အဆင့် ၄ — Function deploy

Actions → **Deploy Neon Development Function → Run workflow → branch: main**။
CI success မရှိတဲ့ commit ဆိုရင် workflow ကိုယ်တိုင် ရပ်ပစ်မယ်။

## အဆင့် ၅ — Verify

Workflow က အလိုအလျောက် စစ်ပေးတယ်: `/health` ok + database connected၊
`/v1/me` unauthenticated 401၊ malformed JWT 401၊ disallowed CORS 403၊
`/v1/catalogue/wards` 200။

ကိုယ်တိုင် ထပ်စစ်ချင်ရင် browser မှာ API URL ရဲ့ `/health` နဲ့
`/v1/catalogue/wards` ကို ဖွင့်ကြည့်ပါ (secret မလိုပါ)။
Catalogue empty list ပြန်ရင် migration အောင်ပေမယ့် ward/shop data မရှိသေးတာပါ —
data ထည့်တာက နောက်အဆင့်ပါ။

## Rollback

- **Function:** Neon Console မှာ အရင် deployment ကို ပြန်ရွေးပါ၊ ဒါမှမဟုတ်
  အရင် commit ကနေ workflow ပြန် run ပါ။
- **Migration:** down migration မရှိပါ။ ပြဿနာရှိရင် Neon branch restore point ကနေ
  ပြန်ယူပါ — ဒါကြောင့် Development branch အရင် စမ်းရတာပါ။
- Frontend က API မရရင် demo fallback ပြနေမှာမို့ live site မပျက်ပါ။
