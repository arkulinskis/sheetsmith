/* A quote from start to finish, in the real app (needs new-dawn's or your own window.UIH helpers loaded first, see
   APP_MAKER/new-dawn/kit/ui_helpers.js; local App Server only): a person asks, the local admin writes and sends it, the
   person accepts, somebody else can't open it. Resolves to {ok, log, token}. */
(async function () {
  const log = [], ok = (c, m) => { if (!c) throw new Error('FAILED: ' + m); log.push('ok   ' + m); };
  const $ = (s) => document.querySelector(s), $$ = (s) => Array.from(document.querySelectorAll(s)), seen = (e) => e && e.offsetParent;
  const text = () => document.body.innerText;
  const put = (el, v) => { el.focus(); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true })); };
  const signOut = async () => { await UIH.page('#profile'); await UIH.click('Sign out'); await UIH.wait(() => window.UI_READY && !seen($('.anvil-role-avatar button')), 'signed out'); await UIH.sleep(800); };
  try {
    const who = await UIH.signUp({ name: 'Priya Anand' });
    await UIH.page('#home');
    $$('.ss-pcard').find((a) => /Northgate/.test(a.textContent)).click();
    await UIH.click('Make my copy', { ms: 40000 });
    await UIH.wait(() => window.UI_READY && seen(UIH.find('Ask us to do it')), 'own copy', 40000);
    const project = location.hash;
    ok(/7 formulas give exactly what Excel stored/.test(text()), 'overview: the example agrees with what Excel stored');
    await UIH.click('Ask us to do it');
    put($$('textarea').find(seen), 'Please keep the colours');
    await UIH.click('Ask for a quote');
    await UIH.wait(() => /You asked for a quote/.test(text()), 'asked');
    await signOut();
    const pw = 'Hb-local-admin-Kq7-2026';
    await UIH.signUp({ name: 'Local Admin', email: 'admin@example.com', password: pw });
    await UIH.page('#admin/quotes');
    const row = await UIH.wait(() => $$('.ad-quote-row').find((r) => /Asked/.test(r.textContent)), 'the request in Admin');
    row.querySelector('a').click();
    await UIH.wait(() => seen($('.qt-edit')) && window.UI_READY, 'the quote editor', 20000);
    const token = location.hash.split('/')[1];
    ok(/They wrote: Please keep the colours/.test(text()) && /\$500/.test(text()), 'admin: what they wrote, and the $500 service first');
    await UIH.click('Another line');
    const line = $$('.qt-eline').pop(), boxes = line.querySelectorAll('input');
    put(boxes[0], 'Logo on the quote'); await UIH.click('Send');
    await UIH.wait(() => /Give every line/.test(UIH.notes().join(' ')), 'a line without an amount is refused');
    put(boxes[1], '120.50'); await UIH.sleep(300);
    ok(/Total \$620\.50/.test(text()), 'admin: the total follows');
    await UIH.click('Send');
    await UIH.wait(() => /Waiting for an answer/.test(text()), 'sent');
    window.QT = '#quote/' + token;
    await signOut();
    await UIH.page('#quote/' + token);
    ok(/isn't shared with this account/.test(text()) && !/Logo/.test(text()), 'a stranger sees nothing');
    await UIH.signIn(who.email, who.password);
    await UIH.page('#home');
    ok(/Your quote for .* is ready: \$620\.50/.test(text()), 'home: the quote waits');
    await UIH.click('Open the quote');
    await UIH.wait(() => seen($('.qt-answer')) && window.UI_READY, 'the quote', 20000);
    return { ok: true, log, project };
  } catch (e) { log.push(String(e && e.message || e)); return { ok: false, log }; }
})();
