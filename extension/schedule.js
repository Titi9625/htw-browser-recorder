const MOODLE_ORIGIN = "https://moodle.htw-berlin.de";

export function meetingLink(raw) {
  try {
    const url = new URL(String(raw).trim());
    if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
    if (url.origin === MOODLE_ORIGIN) {
      const room = /^\/mod\/bigbluebuttonbn\/(?:view|join)\.php$/.test(url.pathname);
      const join = url.pathname === "/mod/bigbluebuttonbn/bbb_view.php" && url.searchParams.get("action") === "join";
      return (room || join) && /^\d+$/.test(url.searchParams.get("id") || "") ? url : null;
    }
    const server = /^bbb[\da-z-]*\.(?:rz\.)?htw-berlin\.de$/i.test(url.hostname);
    return server && /^\/(?:html5client(?:\/|$)|bigbluebutton\/api\/join(?:\/|$))/i.test(url.pathname) ? url : null;
  } catch {
    return null;
  }
}

// Chrome serializes this function into the official Moodle sign-in page.
export function submitMoodleLogin(credentials) {
  if (location.origin !== "https://moodle.htw-berlin.de" || location.pathname !== "/login/index.php") return false;
  const form = document.querySelector("form#login") || document.querySelector("form input[type=password]")?.form;
  const username = form?.querySelector('input[name="username"]');
  const password = form?.querySelector('input[name="password"][type="password"]');
  if (!form || !username || !password || !username.getClientRects().length || !password.getClientRects().length ||
      form.method.toLowerCase() !== "post" || form.querySelector('input[autocomplete="one-time-code"]')) return false;
  const action = new URL(form.getAttribute("action") || location.href, location.href);
  if (action.origin !== location.origin || action.pathname !== "/login/index.php" ||
      !(form.target === "" || form.target === "_self")) return false;
  const blocker = document.querySelector("#loginerrormessage, .loginerrors, iframe[src*='recaptcha']");
  if (blocker?.getClientRects().length) return false;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  for (const [field, value] of [[username, credentials.username], [password, credentials.password]]) {
    setValue.call(field, value);
    field.dispatchEvent(new Event("input", {bubbles: true}));
    field.dispatchEvent(new Event("change", {bubbles: true}));
  }
  form.requestSubmit();
  return true;
}
