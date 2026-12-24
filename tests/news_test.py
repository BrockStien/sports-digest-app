import re, json, os, sys
exec(open("/home/claude/repos/app/tests/my_teams_test.py").read().split("step=0")[0].replace('"8873"','"8874"').replace("localhost:8873","localhost:8874"))
ROW["leagues"]=["nfl","nhl","mlb","cfb","chk","ufc","pga"]
ROW["favorite_teams"]=["Minnesota Vikings","Minnesota Wild","Minnesota Twins","Diego Lopes","Scottie Scheffler"]
ROW["favorites_only_headlines"]=True
def art(h, team=None, n=1, hrs=1):
    cats=[{"type":"team","description":team,"team":{"description":team}}] if team else []
    cats+= [{"type":"team","description":f"Team {i}"} for i in range(n-1)]
    import datetime
    return {"type":"Story","headline":h,"description":"","links":{"web":{"href":"https://espn.com/"+re.sub(r'\W+','-',h)}},"published":(datetime.datetime.utcnow()-datetime.timedelta(hours=hrs)).isoformat()+"Z","categories":cats}
NEWS={"football/nfl":[art("Vikings' offensive struggles put spotlight on Kevin O'Connell","Minnesota Vikings",1,2),art("Live tracking NFL playoff picture","Minnesota Vikings",21,1)],
 "hockey/nhl":[art("Kings beat Wild 9-3","Minnesota Wild",2,5),art("One gift for all 32 NHL teams","Minnesota Wild",36,3)],
 "baseball/mlb":[art("State of AL Central","Minnesota Twins",5,24)],
 "mma/ufc":[art("Diego Lopes storms into lightweight rankings",None,1,8),art("Diego Lopes is ready for another former champion",None,1,9)],
 "golf/pga":[art("Scheffler matches Woods: Scottie Scheffler wins 5th straight award",None,1,26)],
 "football/college-football":[art("Bowl picks: every game","Minnesota Golden Gophers",172,1)],"hockey/mens-college-hockey":[]}
def espn2(route):
    u=route.request.url
    for k,v in NEWS.items():
        if f"/{k}/news" in u: return j(route,{"articles":v})
    return espn(route)
from playwright.sync_api import sync_playwright
R=[]
def check(n,c,x=""): R.append(("PASS" if c else "FAIL")+"  "+n+("  "+x if x else ""))
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(**p.devices["iPhone 13"]); errs=[]
    pg.on("pageerror",lambda e: errs.append(str(e)))
    pg.route(re.compile(r"cdn\.jsdelivr\.net/npm/@supabase.*"),lambda r: r.fulfill(path=LIB,content_type="application/javascript"))
    pg.route(re.compile(r".*supabase\.co/.*"),sbh); pg.route(re.compile(r".*espn\.com/.*"),espn2)
    pg.route(re.compile(r".*espncdn\.com/.*"),lambda r: r.fulfill(status=200,content_type="image/svg+xml",body='<svg xmlns="http://www.w3.org/2000/svg"/>'))
    pg.goto("http://localhost:8874/"); pg.wait_for_selector("#pwForm")
    pg.fill("#email","me@example.com"); pg.fill("#password","rightpass1"); pg.click("#go"); pg.wait_for_timeout(2500)
    pg.locator("nav >> text=News").first.click(); pg.wait_for_timeout(1500)
    chips=pg.locator(".news-lg").all_inner_texts()
    check("buttons only for leagues with stories", chips==["All","NFL 1","NHL 1","MLB 1","UFC 2","Golf 1"], str(chips))
    hl=pg.locator(".news-hl").all_inner_texts()
    check("roundups left out, newest first", hl[:2]==["Vikings' offensive struggles put spotlight on Kevin O'Connell","Kings beat Wild 9-3"] and not any("playoff picture" in h or "all 32" in h or "Bowl" in h for h in hl), str(hl))
    pg.locator("#view").screenshot(path="/tmp/news_all.png")
    pg.click("[data-lgbtn=ufc]"); pg.wait_for_timeout(300)
    hl=pg.locator(".news-hl").all_inner_texts()
    check("UFC filter", len(hl)==2 and all("Lopes" in h for h in hl), str(hl))
    pg.locator("#view").screenshot(path="/tmp/news_ufc.png")
    pg.locator("nav >> text=Games").first.click(); pg.wait_for_timeout(800); pg.locator("nav >> text=News").first.click(); pg.wait_for_timeout(800)
    check("remembers the pick", pg.locator("[data-lgbtn=ufc]").get_attribute("aria-pressed")=="true")
    pg.click("[data-n=all]"); pg.wait_for_timeout(400)
    chips=pg.locator(".news-lg").all_inner_texts()
    check("All news: counts include roundups", "NFL 2" in chips and any(c.startswith("College FB") for c in chips), str(chips))
    pg.click("[data-lgbtn='']"); pg.wait_for_timeout(300)
    check("All button shows everything", len(pg.locator(".news-hl").all_inner_texts())==9)
    check("no page errors", not errs, str(errs))
    b.close()
srv.terminate()
print("\n".join(R))
