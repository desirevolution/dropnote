"""Navigation smoke tests with two isolated profiles and a separate account."""
import os
import re
import socket
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from editor import ROOT, start_url, synced, create


def run(browser, multi):
    with tempfile.TemporaryDirectory() as tmp:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        base = f"http://127.0.0.1:{port}"
        env = dict(os.environ, PORT=str(port), DATA_DIR=tmp, BASE_URL=base,
                   MULTIUSER=str(multi).lower(), TRUSTED_PROXIES="127.0.0.0/8,::1" if multi else "",
                   GUEST_LINKS="false", INSTANCE_PIN="", RATE_LIMIT_MAX="1000", MAX_TTL="never", PAD_PATH="/p")
        log = Path(tmp) / "server.log"
        with log.open("w") as out:
            server = subprocess.Popen(["node", "src/main.ts"], cwd=ROOT, env=env, stdout=out, stderr=out)
        contexts = []
        errors = []

        def page(user):
            headers = {"X-Forwarded-User": user} if multi else {}
            context = browser.new_context(locale="en-US", extra_http_headers=headers)
            contexts.append(context)
            tab = context.new_page()
            tab.set_default_timeout(6000)
            tab.on("pageerror", lambda error: errors.append(str(error)))
            return tab

        def menu(tab, selector):
            tab.locator("#pad-menu > summary").click()
            tab.locator(selector).click()

        try:
            start_url(server, log)
            a, b = page("alice"), page("alice")
            item = create(a, base, "nav-test", "Test space")
            url = base + item["path"]
            b.goto(url)
            a.goto(url)
            synced(a)
            synced(b)
            menu(a, "#favorite-space")
            expect(a.locator("#favorite-space")).to_have_attribute("aria-pressed", "true")
            menu(a, "#set-start-pad")
            expect(a.locator("#start-pad-marker")).to_be_visible()
            if multi:
                expect(b.locator("#favorite-space")).to_have_attribute("aria-pressed", "true")
                expect(b.locator("#start-pad-marker")).to_be_visible()
                other = page("bob")
                other.goto(base + "/")
                synced(other)
                assert other.url == base + "/"
                other.locator('[data-open-dialog="owned-spaces-dialog"]').click()
                expect(other.locator("#favorite-section")).to_be_hidden()
            else:
                expect(b.locator("#favorite-space")).to_have_attribute("aria-pressed", "false")
                b.goto(base + "/")
                synced(b)
                assert b.url == base + "/"
            a.goto(base + "/")
            expect(a).to_have_url(re.compile(url))
            synced(a)
            a.goto(base + "/default")
            synced(a)
            a.locator('[data-open-dialog="owned-spaces-dialog"]').click()
            expect(a.locator("#favorite-list a")).to_have_text("Test space")
            a.locator("#recent-section summary").click()
            expect(a.locator("#recent-list a")).to_have_text("Default")
            a.locator("#favorite-list button").click()
            expect(a.locator("#favorite-section")).to_be_hidden()
            expect(a.locator("#recent-list a")).to_have_text(["Default", "Test space"])
            a.keyboard.press("Escape")
            menu(a, "#set-start-pad")
            expect(a.locator("#start-pad-marker")).to_be_visible()
            a.goto(base + "/")
            synced(a)
            assert a.url == base + "/"
            if not multi:
                for i in range(1, 7):
                    address = f"recent-{i}"
                    create(a, base, address, f"Recent {i}")
                    a.goto(base + "/p/" + address)
                    synced(a)
                a.goto(base + "/p/recent-3")
                synced(a)
                a.locator('[data-open-dialog="owned-spaces-dialog"]').click()
                a.locator("#recent-section summary").click()
                expect(a.locator("#recent-list a")).to_have_text([f"Recent {i}" for i in [3, 6, 5, 4, 2]])
            else:
                legacy = page("carol")
                legacy.goto(base + "/default")
                synced(legacy)
                grant = a.request.put(base + "/api/pads/nav-test/access", headers={"Origin": base},
                                      data={"username": "carol", "role": "read"})
                assert grant.ok, grant.text()
                entry = legacy.request.get(base + "/api/pads/nav-test").json()
                legacy.evaluate("""pad => {
                  const prefix = 'dropnote:user:carol:dropnote:';
                  const old = { slug: pad.slug, createdAt: pad.createdAt, sharedBy: 'alice', url: location.origin + pad.path };
                  localStorage.setItem(prefix + 'my-pads', JSON.stringify([old]));
                  localStorage.setItem(prefix + 'start-pad', JSON.stringify(old));
                }""", entry)
                legacy.goto(url)
                expect(legacy.locator("#favorite-space")).to_have_attribute("aria-pressed", "true")
                expect(legacy.locator("#start-pad-marker")).to_be_visible()
                assert legacy.evaluate("localStorage.getItem('dropnote:user:carol:dropnote:my-pads')") is None
            assert not errors, errors
            print("PASS: navigation", "multiuser" if multi else "single-user", flush=True)
        except Exception:
            print(log.read_text(), errors, flush=True)
            raise
        finally:
            for context in contexts:
                context.close()
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
        try:
            run(browser, False)
            run(browser, True)
        finally:
            browser.close()
