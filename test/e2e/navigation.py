"""Navigation smoke tests with two isolated profiles and a separate account."""
from datetime import datetime, timedelta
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
            entry = "test/e2e/navigation-proxy.mjs" if multi else "src/main.ts"
            server = subprocess.Popen(["node", entry], cwd=ROOT, env=env, stdout=out, stderr=out)
        contexts = []
        errors = []

        def page(user):
            context = browser.new_context(locale="en-US")
            if multi:
                context.add_cookies([{"name": "test_user", "value": user, "url": base, "httpOnly": True}])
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
            expect(a.locator("#quick-expiry")).to_be_hidden()
            menu(a, "#change-ttl")
            a.locator("#manage-ttl").select_option("custom")
            a.locator("#expiry-date").fill((datetime.now() + timedelta(minutes=7)).strftime("%Y-%m-%dT%H:%M"))
            a.locator("#ttl-form button").click()
            deadline = b.locator("#expires-at")
            expect(deadline).to_have_attribute("data-level", "critical")
            before = datetime.fromisoformat(deadline.get_attribute("datetime").replace("Z", "+00:00"))
            a.locator("#quick-expiry").click()
            a.locator('[data-add="3600"]').click()
            expect(deadline).to_have_attribute("data-level", "hours")
            after = datetime.fromisoformat(deadline.get_attribute("datetime").replace("Z", "+00:00"))
            assert after - before == timedelta(hours=1)
            a.locator("#quick-expiry").click()
            a.locator('[data-add="never"]').click()
            expect(deadline).to_be_hidden()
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
                other.keyboard.press("Escape")
                other.keyboard.press("Control+Space")
                other.locator("#switch-query").fill("nav-test")
                expect(other.locator("#switch-status")).to_have_text("No matching spaces")
                other.keyboard.press("Escape")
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
            expect(a.locator("#space-heading")).to_be_visible()
            editor = a.locator("#note .cm-content")
            editor.focus()
            a.keyboard.press("Control+Space")
            expect(a.locator("#switch-query")).to_be_focused()
            expect(a.locator("#switch-results [role=option]")).to_contain_text(["Test space"])
            a.locator("#switch-query").fill("nonexistent")
            expect(a.locator("#switch-status")).to_have_text("No matching spaces")
            a.keyboard.press("Escape")
            expect(editor).to_be_focused()
            bounds = a.locator("#space-heading").bounding_box()
            a.mouse.click(bounds["x"] + 5, bounds["y"] + 5)
            expect(a.locator("#space-switcher")).to_be_visible()
            a.locator("#switch-query").fill("/p/nav-test")
            expect(a.locator("#switch-results [aria-selected=true]")).to_contain_text("Test space")
            a.keyboard.press("Enter")
            expect(a).to_have_url(re.compile(url + r"\?spaceId="))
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
                a.locator("#space-sort").select_option("name")
                expect(a.locator("#owned-spaces-list a").first).to_have_text("Recent 1")
                a.locator("#space-query").fill("TEST SPA")
                expect(a.locator("#owned-spaces-list li:visible")).to_have_count(1)
                a.locator("#space-filters [value=encrypted]").check()
                expect(a.locator("#space-empty")).to_be_visible()
                a.keyboard.press("Escape")
                a.reload()
                synced(a)
                expect(a.locator("#space-sort")).to_have_value("name")
                a.set_viewport_size({"width": 320, "height": 640})
                a.locator("#switch-space").click()
                a.locator("#switch-query").fill("recent-")
                expect(a.locator("#switch-results [role=option]")).to_have_count(6)
                a.keyboard.press("ArrowDown")
                expect(a.locator("#switch-results [aria-selected=true]")).to_contain_text("Recent 2")
                a.keyboard.press("ArrowUp")
                expect(a.locator("#switch-results [aria-selected=true]")).to_contain_text("Recent 1")
                assert a.locator("#space-switcher").evaluate("el => el.scrollWidth <= el.clientWidth")
                a.keyboard.press("Enter")
                expect(a).to_have_url(re.compile(base + "/p/recent-1"))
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
                legacy.keyboard.press("Control+Space")
                legacy.locator("#switch-query").fill("nav-test")
                expect(legacy.locator("#switch-results [role=option]")).to_have_count(1)
                revoked = a.request.put(base + "/api/pads/nav-test/access", headers={"Origin": base},
                                        data={"username": "carol", "role": None})
                assert revoked.ok
                expect(legacy.locator("#switch-results [role=option]")).to_have_count(0)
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
