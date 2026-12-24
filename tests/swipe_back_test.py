# Swipe from the left edge to go back (Dec 24). Mocked data only. Run: python3 tests/swipe_back_test.py
import re, os
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "my_teams_test.py")).read().split("step=0")[0].replace('"8873"','"8876"').replace("localhost:8873","localhost:8876"))
from playwright.sync_api import sync_playwright
R=[]
def check(n,c,x=""): R.append(("PASS" if c else "FAIL")+"  "+n+("  "+x if x else ""))
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(**p.devices["iPhone 13"]); pg=ctx.new_page(); errs=[]
    pg.on("pageerror",lambda e: errs.append(str(e)))
    pg.route(re.compile(r"cdn\.jsdelivr\.net/npm/@supabase.*"),lambda r: r.fulfill(path=LIB,content_type="application/javascript"))
    pg.route(re.compile(r".*supabase\.co/.*"),sbh); pg.route(re.compile(r".*espn\.com/.*"),espn)
    pg.route(re.compile(r".*espncdn\.com/.*"),lambda r: r.fulfill(status=200,content_type="image/svg+xml",body='<svg xmlns="http://www.w3.org/2000/svg"/>'))
    cdp=ctx.new_cdp_session(pg)
    def swipe(x0, x1, y=400, steps=12, ms=180):
        cdp.send("Input.dispatchTouchEvent",{"type":"touchStart","touchPoints":[{"x":x0,"y":y}]})
        for i in range(1,steps+1):
            cdp.send("Input.dispatchTouchEvent",{"type":"touchMove","touchPoints":[{"x":x0+(x1-x0)*i/steps,"y":y+i}]}); pg.wait_for_timeout(ms//steps)
        cdp.send("Input.dispatchTouchEvent",{"type":"touchEnd","touchPoints":[]}); pg.wait_for_timeout(500)
    pg.goto("http://localhost:8876/"); pg.wait_for_selector("#pwForm")
    pg.fill("#email","me@example.com"); pg.fill("#password","rightpass1"); pg.click("#go"); pg.wait_for_timeout(2500)
    pg.locator("nav >> text=My Teams").first.click(); pg.wait_for_timeout(1000)
    pg.click("#toSettings"); pg.wait_for_timeout(700)
    insettings=lambda: pg.locator("#toTeams").is_visible()
    check("opened Settings", insettings())
    swipe(200, 380); check("swipe from the middle does NOT go back", insettings())
    swipe(10, 60);   check("short edge swipe does NOT go back", insettings())
    swipe(10, 330);  check("edge swipe goes back to My Teams", not insettings() and pg.locator("#toSettings").is_visible())
    check("page is back in place (no leftover slide)", pg.evaluate("document.getElementById('view').style.transform")=="")
    pg.click("#toSettings"); pg.wait_for_timeout(600)
    swipe(5, 120, steps=4, ms=60); check("quick flick from the edge goes back", not insettings())
    pg.locator("nav >> text=Games").first.click(); pg.wait_for_timeout(800)
    swipe(10, 330); check("no back button (Games tab): nothing happens", pg.locator("nav >> text=Games").first.get_attribute("aria-current")=="page")
    check("no page errors", not errs, str(errs))
    b.close()
srv.terminate()
print("\n".join(R))
