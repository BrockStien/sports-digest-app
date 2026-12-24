# Settings › Appearance › "DraftKings links on betting lines" switch saves right away (Dec 24). Mocked data only.
import re, os
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "my_teams_test.py")).read().split("step=0")[0].replace('"8873"','"8877"').replace("localhost:8873","localhost:8877"))
from playwright.sync_api import sync_playwright
R=[]
def check(n,c,x=""): R.append(("PASS" if c else "FAIL")+"  "+n+("  "+x if x else ""))
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(**p.devices["iPhone 13"]); errs=[]
    pg.on("pageerror",lambda e: errs.append(str(e)))
    pg.route(re.compile(r"cdn\.jsdelivr\.net/npm/@supabase.*"),lambda r: r.fulfill(path=LIB,content_type="application/javascript"))
    pg.route(re.compile(r".*supabase\.co/.*"),sbh); pg.route(re.compile(r".*espn\.com/.*"),espn)
    pg.goto("http://localhost:8877/"); pg.wait_for_selector("#pwForm")
    pg.fill("#email","me@example.com"); pg.fill("#password","rightpass1"); pg.click("#go"); pg.wait_for_timeout(2500)
    pg.locator("nav >> text=My Teams").first.click(); pg.wait_for_timeout(800)
    pg.click("#toSettings"); pg.wait_for_timeout(600)
    pg.locator("[data-grp=look] summary").click(); pg.wait_for_timeout(300)
    sw=pg.locator("#betting_links")
    check("switch is on by default", sw.is_checked())
    n=len(writes); pg.locator("label.switch:has(#betting_links)").click(); pg.wait_for_timeout(600)
    check("turning it off saves betting_links=false", len(writes)>n and writes[-1]=={"betting_links": False}, str(writes[-1:]))
    pg.locator("label.switch:has(#betting_links)").click(); pg.wait_for_timeout(600)
    check("turning it on saves betting_links=true", writes[-1]=={"betting_links": True}, str(writes[-1:]))
    check("no page errors", not errs, str(errs))
    b.close()
srv.terminate()
print("\n".join(R))
