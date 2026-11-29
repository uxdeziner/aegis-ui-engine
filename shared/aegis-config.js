/* AegisUI public configuration.
 *
 * Everything in this file is safe to publish. The Supabase "publishable" key
 * only allows what the database's row-level security allows: visitors can add
 * themselves to the early-access list and request a sign-in link, nothing more.
 *
 * NEVER put the secret (service_role) key, the database password or any other
 * secret in this file or anywhere else in the repo.
 */
(function (root) {
  'use strict';
  root.AegisConfig = Object.freeze({
    supabaseUrl: 'https://iplkxenbxplaxgfscoal.supabase.co',
    supabaseKey: 'sb_publishable_EFh_LGso460A5IxHknRDCQ__e7fC4Dp',
    // Address shown on the privacy page for questions and deletion requests.
    contactEmail: 'aegisui.support@gmail.com'   // shown on the privacy page for data requests
  });
})(typeof window !== 'undefined' ? window : globalThis);
