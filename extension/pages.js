// Runs inside the page. Chrome serializes this function, so keep its helpers here.
export function inspectPage(job, perform) {
  const moodle = location.hostname === "moodle.htw-berlin.de";
  const path = location.pathname;
  const main = window === window.top;
  const clean = value => (value || "").replace(/\s+/g, " ").trim();
  const words = value => clean(value).toLocaleLowerCase("de");
  const shown = el => el.getClientRects().length && !el.closest("[hidden], [aria-hidden=true]");
  const label = el => clean(
    el.getAttribute("aria-label") || el.getAttribute("title") || el.innerText ||
    el.getAttribute("value") || el.textContent);
  const controls = () => [...document.querySelectorAll(
    "button, a, [role=button], input[type=submit], input[type=button]")]
    .filter(el => shown(el) && !el.disabled && el.getAttribute("aria-disabled") !== "true");
  const url = raw => {
    try {
      const candidate = new URL(raw, location.href);
      return candidate.protocol === "https:" &&
        !candidate.username && !candidate.password &&
        (candidate.hostname === "htw-berlin.de" || candidate.hostname.endsWith(".htw-berlin.de"))
        ? candidate : null;
    } catch {
      return null;
    }
  };
  const isActivity = link => link?.hostname === "moodle.htw-berlin.de" &&
    /\/mod\/bigbluebuttonbn\/(view|join)\.php$/.test(link.pathname);
  const isMoodleJoin = link => link?.hostname === "moodle.htw-berlin.de" &&
    (link.pathname === "/mod/bigbluebuttonbn/join.php" ||
     link.pathname === "/mod/bigbluebuttonbn/bbb_view.php" && link.searchParams.get("action") === "join");
  const isClient = link => link && /\/(html5client|bigbluebutton\/api\/join)(\/|$)/i.test(link.pathname);
  const allLinks = root => [...root.querySelectorAll("a[href]")].map(el => ({
    el, label: label(el), link: url(el.getAttribute("href"))
  })).filter(item => item.link);
  const headings = [...document.querySelectorAll(
    "h1, h2, [role=dialog] h3, [role=dialog] h4, [role=alertdialog], [data-test=meetingEndedModal]")]
    .filter(shown).map(el => clean(el.innerText || el.textContent));

  if (!moodle && /\/html5client(\/|$)/i.test(path)) {
    if (headings.some(value => /meeting (has )?ended|sitzung (wurde )?beendet|konferenz (wurde )?beendet|das meeting (wurde )?beendet/i.test(value))) {
      return {type: "ended"};
    }
    const options = controls();
    const micPolicy = document.permissionsPolicy || document.featurePolicy;
    const devicesBlocked = Boolean(micPolicy &&
      !micPolicy.allowsFeature("microphone") && !micPolicy.allowsFeature("camera"));
    const listen = options.find(el => /^(?:nur zuhören|nur hören|listen only|listen-only)(?:\b|$)/i.test(label(el)) ||
      /^(?:listenOnlyBtn|listenOnlyButton)$/.test(el.getAttribute("data-test") || ""));
    const noMicChoices = [...document.querySelectorAll("select option")].filter(el =>
      /no microphone|kein mikrofon|ohne mikrofon|listen only|nur zuhören/i.test(label(el)) &&
      shown(el.parentElement));
    const join = options.find(el => /^(join audio|audio beitreten|an audio teilnehmen|audio verbinden)$/i.test(label(el)));
    const openAudio = options.find(el => /^(?:audio starten|start audio|join audio with options)$/i.test(label(el)));
    const connected = options.some(el => /^(unmute|stumm(schaltung)? aufheben|freischalten|audio beenden|mikrofon (einschalten|aktivieren)|leave audio|audio verlassen)(\b|$)/i.test(label(el))) ||
      !!document.querySelector('[data-test="muted"][aria-pressed="true"], [data-test="unmuteMicButton"], [data-test="leaveAudio"]');
    const mute = options.find(el => /^(?:mute(?: microphone)?|mikrofon stummschalten|stummschalten)$/i.test(label(el)));
    if (!devicesBlocked) return {type: "unprotected"};
    if (perform === "audio") {
      for (const media of document.querySelectorAll("audio")) {
        if (!media.srcObject?.getAudioTracks?.().length) continue;
        if (media.sinkId && media.setSinkId) void media.setSinkId("").catch(() => {});
        if (media.paused) void media.play().catch(() => {});
      }
      if (mute) mute.click();
      if (listen && !connected) {
        listen.click();
        return {type: "audio-click", clicked: true};
      }
      if (join && noMicChoices.length) {
        const option = noMicChoices[0];
        option.parentElement.value = option.value;
        option.parentElement.dispatchEvent(new Event("change", {bubbles: true}));
      }
      if (join && !connected) {
        join.click();
        return {type: "audio-click", clicked: true};
      }
    }
    if (connected) return {type: "listening"};
    if (perform === "audio" && openAudio && !listen && !join) {
      openAudio.click();
      return {type: "audio-click", clicked: true};
    }
    if (listen || join || openAudio) return {type: "audio-ready"};
    if (headings.some(value => /wait|warten|moderator/i.test(value))) return {type: "lobby"};
    return {type: "client"};
  }

  if (!moodle || !main) return {type: "other"};
  if (/^\/login\//.test(path) ||
      document.querySelector("form#login input[type=password], #username + #password")) {
    const password = document.querySelector("form input[type=password]");
    const form = password?.form;
    const username = form?.querySelector('input[name="username"], input[autocomplete="username"]');
    const submit = form?.querySelector('#loginbtn, button[type=submit], input[type=submit]');
    const destination = url(form?.getAttribute("action") || location.href);
    const normalForm = destination?.origin === location.origin &&
      /\/login\/index\.php$/.test(destination.pathname) && form?.method.toLowerCase() === "post";
    const error = document.querySelector("#loginerrormessage, .loginerrors, #loginform .alert-danger");
    const filled = Boolean(username?.matches(":-webkit-autofill") && password?.matches(":-webkit-autofill"));
    if (perform === "login" && normalForm && filled && !(error && shown(error)) &&
        submit && shown(submit) && !submit.disabled) {
      submit.click();
      return {type: "login-submitted"};
    }
    return {type: "login", autofill: normalForm && filled && !(error && shown(error))};
  }

  if (job.url && (isActivity(url(location.href)) || isActivity(url(job.url)) && path.includes("/bigbluebuttonbn/"))) {
    const ready = document.querySelector("#join_button, #join-room, [data-action=join], [data-action=joinroom], [data-action=join-room]");
    const join = [ready, ...controls()].find(el => el && shown(el) && !el.disabled &&
      el.getAttribute("aria-disabled") !== "true" &&
      ((el === ready) || isMoodleJoin(url(el.getAttribute("href"))) || /^(join (session|room|meeting)( now)?|beitreten|an (der )?(konferenz|sitzung) teilnehmen|(sitzung|raum|meeting|konferenz) beitreten|(sitzung|raum|meeting|konferenz) (betreten|starten)|teilnehmen)$/i.test(label(el))));
    if (join) {
      if (perform === "join") {
        const link = url(join.getAttribute("href"));
        if (isMoodleJoin(link) || isClient(link)) return {type: "navigate", url: link.href};
        const form = join.form || join.closest("form");
        if (form) form.target = "_self";
        if (join.matches("a")) join.target = "_self";
        join.click();
        return {type: "join-ready", clicked: true};
      }
      return {type: "join-ready"};
    }
    const embedded = [...document.querySelectorAll("iframe[src]")]
      .some(el => isClient(url(el.getAttribute("src"))));
    return {type: embedded ? "embedded" : "room-wait"};
  }

  const isNotificationPage = /\/message\/output\/popup\//.test(path);
  const isPost = /\/mod\/forum\/discuss\.php$/.test(path);
  const isCourse = /\/course\/view\.php$/.test(path);
  const selected = job.trail.length > 0;
  const query = words(job.keyword);
  const rowSelectors = [
    '[data-region="notification-content-item-container"]', '[data-region="notification"]',
    '[data-region="notification-content-item"]', '[data-region="content-item"]',
    ".notification-area .notification", ".popover-region-content .notification",
    ".notification-area .content-item", ".notification-item", "[data-notification-id]"
  ].join(", ");
  const containers = [...document.querySelectorAll(rowSelectors)].filter(shown);
  const rows = containers.filter(el => !containers.some(parent => parent !== el && parent.contains(el)));
  const matching = rows.find(el => words(el.innerText || el.textContent).includes(query));
  if (!selected && !matching) {
    const bell = document.querySelector(
      '.popover-region-notifications [data-region="popover-region-toggle"], ' +
      '[data-region="popover-region-toggle"][aria-controls*="notification"]');
    if (bell && bell.getAttribute("aria-expanded") !== "true" && perform === "notify") {
      bell.click();
      return {type: "notification-open"};
    }
    const viewAll = allLinks(document).find(({link}) =>
      link.hostname === "moodle.htw-berlin.de" && /\/message\/output\/popup\/notifications\.php$/.test(link.pathname));
    return {type: "notification-wait", fallback: !isNotificationPage ? viewAll?.link.href : undefined};
  }

  if (!matching && !isNotificationPage && !isPost && !isCourse) return {type: "other"};
  // Restrict a forum link to the post linked by the notification whenever a post id is present.
  const postId = location.hash.match(/^#p(\d+)$/)?.[1];
  const scope = matching || (isPost && postId && document.getElementById("p" + postId)) ||
    (isPost && document.querySelector(".forumpost, [data-region=post-content]")) ||
    document.querySelector("#region-main") || document.body;
  const name = matching ? clean(matching.querySelector(".subject, [data-region=subject], h3, h4")?.textContent ||
    matching.innerText || matching.textContent).slice(0, 140) : "";
  const anchors = allLinks(scope);
  const rawLinks = [...(scope.innerText || "").matchAll(/https:\/\/[^\s<>"']+/g)]
    .map(match => url(match[0].replace(/[),.;]+$/, ""))).filter(Boolean)
    .map(link => ({link, label: ""}));
  const available = [...anchors, ...rawLinks].filter(({link}) => !job.trail.includes(link.href));
  const rooms = [...new Map(available.filter(({link}) => isActivity(link) || isClient(link))
    .map(item => [item.link.href, item])).values()];
  const careerRoom = rooms.filter(item =>
    /career service|veranstaltungsraum|event room/i.test(item.label));
  if (rooms.length === 1 || careerRoom.length === 1) {
    return {type: "room-url", url: (careerRoom[0] || rooms[0]).link.href, name};
  }
  if (rooms.length > 1) return {type: "ambiguous"};
  const next = available.find(({link}) => link.hostname === "moodle.htw-berlin.de" &&
    /\/mod\/forum\/discuss\.php$/.test(link.pathname)) ||
    available.find(({link}) => link.hostname === "moodle.htw-berlin.de" &&
      /\/message\/output\/popup\/(notification|notifications)\.php$/.test(link.pathname) && link.search) ||
    available.find(({link}) => link.hostname === "moodle.htw-berlin.de" &&
      /\/course\/view\.php$/.test(link.pathname));
  if (next) return {type: "read-url", url: next.link.href, name};
  if (matching && perform === "notify") {
    const detail = matching.querySelector('[data-action="view-notification"], [data-action="view-full-notification"]');
    if (detail && shown(detail)) {
      detail.click();
      return {type: "notification-open"};
    }
  }
  return {type: "matched-no-link", name};
}

// A Moodle Join button can open the client through window.open. Keep its normal
// handoff in the captured tab so the stream follows the meeting.
export function keepJoinInTab() {
  if (location.hostname !== "moodle.htw-berlin.de" ||
      !location.pathname.includes("/mod/bigbluebuttonbn/")) return;
  const original = window.open;
  const wrapper = function (href, target, features) {
    if (href) {
      const next = new URL(href, location.href);
      if (next.protocol === "https:" && next.hostname.endsWith(".htw-berlin.de") &&
          /bigbluebutton|html5client/i.test(next.pathname)) {
        location.assign(next.href);
        return window;
      }
    }
    return original.call(window, href, target, features);
  };
  window.open = wrapper;
  setTimeout(() => { if (window.open === wrapper) window.open = original; }, 15000);
}
