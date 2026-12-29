/**
 * The two pages the OAuth flow sends a person to: sign in (or sign up) and consent.
 * They are plain HTML with a little script. Each one posts the signed OAuth query
 * (`oauth_query`, the page's own query string, signed by Better Auth) back to Better Auth,
 * which then redirects the browser onwards to Claude or ChatGPT.
 */

const STYLE = `
  body { font-family: system-ui, sans-serif; max-width: 380px; margin: 60px auto; padding: 0 16px; color: #222; }
  h1 { font-size: 1.4rem; } label { display: block; margin-top: 12px; font-size: .9rem; }
  input { width: 100%; padding: 8px; margin-top: 4px; box-sizing: border-box; }
  button { margin-top: 16px; padding: 10px 14px; width: 100%; cursor: pointer; }
  .muted { color: #666; font-size: .85rem; } .error { color: #b00020; min-height: 1.2em; }
  .row { display: flex; gap: 8px; } .row button { flex: 1; }`;

/** Shared script: post JSON with the signed query, then follow the redirect Better Auth returns. */
const SCRIPT = `
  const oauthQuery = location.search.slice(1);
  async function post(path, body) {
    const res = await fetch("/api/auth" + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ ...body, oauth_query: oauthQuery }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || data.error_description || "Something went wrong (" + res.status + ")");
    const next = data.url || data.redirect_uri || data.redirectURI;
    if (next) { location.href = next; return; }
    throw new Error("Signed in, but there was nowhere to continue to. Start again from Claude or ChatGPT.");
  }
  function show(err) { document.getElementById("error").textContent = err.message; }`;

function page(title: string, body: string, script: string): Response {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>${STYLE}</style></head><body>${body}<script>${SCRIPT}${script}</script></body></html>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      // No other site may frame these pages (clickjacking), and only our own script runs.
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
    },
  });
}

export function loginPage(): Response {
  return page(
    "Sign in: Stockroom notes",
    `<h1>Stockroom notes</h1>
<p class="muted">Sign in to connect your account notes. New here? Fill in your name and choose <b>Create account</b>.</p>
<form id="form">
  <label>Name (only for a new account)<input name="name" autocomplete="name"></label>
  <label>Email<input name="email" type="email" required autocomplete="email"></label>
  <label>Password (10+ characters)<input name="password" type="password" required minlength="10" autocomplete="current-password"></label>
  <div class="row"><button type="submit" name="action" value="signin">Sign in</button>
  <button type="submit" name="action" value="signup">Create account</button></div>
  <p id="error" class="error" role="alert"></p>
</form>`,
    `
  document.getElementById("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const f = new FormData(event.target);
    const action = event.submitter && event.submitter.value;
    const email = f.get("email"), password = f.get("password");
    try {
      if (action === "signup") {
        const name = (f.get("name") || "").trim() || String(email).split("@")[0];
        await post("/sign-up/email", { name, email, password });
      } else {
        await post("/sign-in/email", { email, password });
      }
    } catch (err) { show(err); }
  });`,
  );
}

export function consentPage(): Response {
  return page(
    "Allow access: Stockroom notes",
    `<h1>Allow access?</h1>
<p><b id="client">An AI app</b> wants to use your Stockroom account notes: read, create and delete your notes, and see your company's members if you are an admin.</p>
<p class="muted">Requested access: <span id="scope"></span></p>
<div class="row"><button id="allow">Allow</button><button id="deny">Deny</button></div>
<p id="error" class="error" role="alert"></p>`,
    `
  const params = new URLSearchParams(location.search);
  document.getElementById("client").textContent = params.get("client_id") || "An AI app";
  document.getElementById("scope").textContent = params.get("scope") || "basic profile";
  document.getElementById("allow").onclick = () => post("/oauth2/consent", { accept: true }).catch(show);
  document.getElementById("deny").onclick = () => post("/oauth2/consent", { accept: false }).catch(show);`,
  );
}
