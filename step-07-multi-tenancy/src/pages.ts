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

/**
 * The company picker, shown after sign-in to a user who belongs to more than one company. It sets the
 * chosen company as the session's active one, then continues the OAuth flow: the token that comes
 * out speaks for that company only. Reconnecting shows it again, which is how a user switches.
 */
export function selectCompanyPage(): Response {
  return page(
    "Choose a company: Stockroom",
    `<h1>Which company?</h1>
<p class="muted">You belong to more than one company. The AI app will work in the one you choose. To switch later, reconnect.</p>
<form id="form"><div id="list">Loading…</div><button type="submit">Continue</button>
<p id="error" class="error" role="alert"></p></form>`,
    `
  (async () => {
    const res = await fetch("/api/auth/organization/list", { credentials: "same-origin" });
    const companies = res.ok ? await res.json() : [];
    const list = document.getElementById("list");
    list.textContent = "";
    for (const [i, c] of companies.entries()) {
      const label = document.createElement("label");
      const input = Object.assign(document.createElement("input"), { type: "radio", name: "org", value: c.id, checked: i === 0 });
      input.style.width = "auto";
      label.append(input, " ", c.name); // textContent only: a company name is never read as HTML
      list.append(label);
    }
    if (companies.length === 0) list.textContent = "No companies found. Start again from Claude or ChatGPT.";
  })();
  document.getElementById("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const organizationId = new FormData(event.target).get("org");
    try {
      const set = await fetch("/api/auth/organization/set-active", {
        method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin",
        body: JSON.stringify({ organizationId }),
      });
      if (!set.ok) throw new Error("Could not choose that company (" + set.status + ")");
      await post("/oauth2/continue", { postLogin: true });
    } catch (err) { show(err); }
  });`,
  );
}

/**
 * Accepting an invitation: the invitee opens the link an admin shared, signs in here if needed, and
 * accepts. Better Auth checks the invitation is pending, unexpired, for this signed-in user's email,
 * and that the email is verified. Then they reconnect in Claude or ChatGPT and pick the company.
 */
export function acceptInvitationPage(): Response {
  return page(
    "Join a company: Stockroom",
    `<h1>Join a company</h1>
<div id="signin" hidden>
  <p class="muted">Sign in with the email address the invitation was sent to.</p>
  <form id="form">
    <label>Email<input name="email" type="email" required autocomplete="email"></label>
    <label>Password<input name="password" type="password" required autocomplete="current-password"></label>
    <button type="submit">Sign in</button>
  </form>
</div>
<div id="invite" hidden><p>Signed in as <b id="who"></b>.</p><button id="accept">Accept the invitation</button></div>
<p id="done" hidden>You have joined the company. Reconnect Stockroom in Claude or ChatGPT and choose it.</p>
<p id="error" class="error" role="alert"></p>`,
    `
  const invitationId = new URLSearchParams(location.search).get("id");
  const json = (path, body) => fetch("/api/auth" + path, {
    method: body ? "POST" : "GET", credentials: "same-origin",
    headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.message || "Something went wrong (" + r.status + ")"); return d; });
  async function load() {
    const session = await json("/get-session").catch(() => null);
    document.getElementById("signin").hidden = !!(session && session.user);
    document.getElementById("invite").hidden = !(session && session.user);
    if (session && session.user) document.getElementById("who").textContent = session.user.email;
  }
  document.getElementById("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const f = new FormData(event.target);
    try { await json("/sign-in/email", { email: f.get("email"), password: f.get("password") }); await load(); } catch (err) { show(err); }
  });
  document.getElementById("accept").onclick = async () => {
    try {
      await json("/organization/accept-invitation", { invitationId });
      document.getElementById("invite").hidden = true;
      document.getElementById("done").hidden = false;
    } catch (err) { show(err); }
  };
  if (!invitationId) show(new Error("This link has no invitation in it.")); else load();`,
  );
}
