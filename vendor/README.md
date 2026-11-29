# Vendored libraries

Committed so the live site makes no third-party script requests.

| File | Library | Version | Licence | Source |
| --- | --- | --- | --- | --- |
| `supabase.js` | `@supabase/supabase-js` (UMD build, exposes `window.supabase`) | 2.119.0 | MIT (`supabase-js.LICENSE.txt`) | `npm pack @supabase/supabase-js@2.119.0`, file `dist/umd/supabase.js`, unchanged |

To update: `npm pack @supabase/supabase-js@<version>`, copy `package/dist/umd/supabase.js` here, update this table, then run `npm test` and `npm run test:browser`.
