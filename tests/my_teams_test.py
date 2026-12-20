# My Teams 'Leagues & teams' checks (26). Mocked data only. Run: python3 tests/my_teams_test.py
import json, re, subprocess, time, sys, os
from playwright.sync_api import sync_playwright
LIB=os.environ.get("SUPABASE_JS","/home/claude/tools/node_modules/@supabase/supabase-js/dist/umd/supabase.js")
APP=os.environ.get("APP_DIR", os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT=os.environ.get("SHOTS","/tmp/sd-shots"); os.makedirs(OUT, exist_ok=True)
W=int(os.environ.get("W","390")); THEME=os.environ.get("THEME","light"); FIRST=os.environ.get("FIRST")=="1"
srv=subprocess.Popen(["python3","-m","http.server","8873","-d",APP],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
UID="9524e5af-9672-4339-81ad-ab393d9b460d"
USER={"id":UID,"email":"me@example.com","aud":"authenticated","role":"authenticated"}
SESSION={"access_token":"a.b.c","token_type":"bearer","expires_in":3600,"expires_at":int(time.time())+3600*24*30,"refresh_token":"r","user":USER}
ROW={"theme":THEME,"id":UID,"email":"me@example.com","name":"Brock","leagues":["nfl","nhl","mlb","chk","pga"],
     "favorite_teams":["Minnesota Wild","Minnesota Golden Gophers","Minnesota Twins","Minnesota Vikings","Scottie Scheffler"],
     "favorite_players":[{"league":"nhl","id":"3942335","name":"Kirill Kaprizov","team_id":"30","team":"Minnesota Wild"},{"league":"nhl","id":"4565233","name":"Matt Boldy","team_id":"30","team":"Minnesota Wild"}],
     "timezone":"America/Chicago","active":True}
def T(i,n,nick,short,abbr,conf=""): return {"id":i,"name":n,"nick":nick,"short":short,"abbr":abbr,"logo":"https://a.espncdn.com/x.png","conf":conf}
TEAMS={"nfl":[T("16","Minnesota Vikings","Vikings","Vikings","MIN"),T("9","Green Bay Packers","Packers","Packers","GB")],
 "nhl":[T("30","Minnesota Wild","Wild","Wild","MIN"),T("6","Edmonton Oilers","Oilers","Oilers","EDM")],
 "mlb":[T("9","Minnesota Twins","Twins","Twins","MIN"),T("10","New York Yankees","Yankees","Yankees","NYY")],
 "nba":[T("16","Minnesota Timberwolves","Timberwolves","Timberwolves","MIN")],
 "cfb":[T("135","Minnesota Golden Gophers","Golden Gophers","Minnesota","MINN","Big Ten"),T("130","Michigan Wolverines","Wolverines","Michigan","MICH","Big Ten"),T("2","Auburn Tigers","Tigers","Auburn","AUB","SEC")],
 "cbb":[T("135","Minnesota Golden Gophers","Golden Gophers","Minnesota","MINN","Big Ten")],
 "chk":[T("135","Minnesota Golden Gophers","Golden Gophers","Minnesota","MINN","Big Ten"),T("2751","Denver Pioneers","Pioneers","Denver","DU","NCHC")],
 "pga":[{"id":"1","name":"Scottie Scheffler"},{"id":"2","name":"Rory McIlroy"},{"id":"3","name":"Xander Schauffele"},{"id":"4","name":"Collin Morikawa"}],
 "ufc":[{"id":"5","name":"Jon Jones"}],"f1":[{"id":"6","name":"Max Verstappen"}],"nascar":[{"id":"7","name":"Kyle Larson"}]}
CONFS={"cfb":["Big Ten","SEC"],"cbb":["Big Ten"],"chk":["Big Ten","NCHC"]}
FEAT={"pga":["Scottie Scheffler","Rory McIlroy","Xander Schauffele","Collin Morikawa"],"ufc":["Jon Jones"],"f1":["Max Verstappen"],"nascar":["Kyle Larson"]}
STARS={"nhl:30":[{"id":"3942335","name":"Kirill Kaprizov","pos":"LW","stat":"23 Goals"},{"id":"4320548","name":"Quinn Hughes","pos":"D","stat":"33 Assists"},{"id":"4874737","name":"Jesper Wallstedt","pos":"G","stat":"2.33 GAA"}],
 "nfl:16":[{"id":"4262921","name":"Justin Jefferson","pos":"WR","stat":"929 REC"}],"mlb:9":[{"id":"41311","name":"Kody Clemens","pos":"2B","stat":"27 HR"}]}
LINES={"3942335":{"id":"3942335","jersey":"97","color":"124734","injury":"","last":{"date":"2026-12-20T00:00:00Z","vs":"vs MTL","result":"L","line":"2 G"}},
       "4565233":{"id":"4565233","jersey":"12","color":"124734","injury":"Day-To-Day","last":{"date":"2026-12-20T00:00:00Z","vs":"vs MTL","result":"L","line":"2 A"}}}
writes=[]
def j(route,b,status=200): route.fulfill(status=status,content_type="application/json",headers={"Access-Control-Allow-Origin":"*"},body=json.dumps(b))
def sbh(route):
    u=route.request.url; m=route.request.method
    if "/rpc/" in u: return j(route,False if "is_admin" in u else [])
    if "/functions/v1/teams" in u:
        lg=re.search(r"league=([^&]+)",u).group(1)
        if "stars=" in u: return j(route,{"stars":STARS.get(f"{lg}:{re.search(r'stars=(\d+)',u).group(1)}",[])})
        if "players=" in u: return j(route,{"players":[LINES[i] for i in re.search(r"players=([\d,]+)",u).group(1).split(",") if i in LINES]})
        if "team=" in u or "opening" in u: return j(route,{})
        return j(route,{"teams":TEAMS.get(lg,[]),"conferences":CONFS.get(lg,[]),"featured":FEAT.get(lg,[])})
    if "grant_type=password" in u: return j(route,SESSION)
    if "/auth/v1/user" in u: return j(route,USER)
    if "/rest/v1/subscribers" in u:
        if m=="PATCH": writes.append(json.loads(route.request.post_data or "{}")); return route.fulfill(status=204,headers={"Access-Control-Allow-Origin":"*"})
        return j(route,[] if FIRST else ROW) if "single" not in u else j(route,ROW)
    return j(route,[])
SEARCH={"results":[{"type":"player","contents":[
  {"type":"player","displayName":"Leon Draisaitl","uid":"s:70~l:90~a:3114727","defaultLeagueSlug":"nhl","subtitle":"Edmonton Oilers"},
  {"type":"player","displayName":"Anthony Edwards","uid":"s:40~l:46~a:4594268","defaultLeagueSlug":"nba","subtitle":"Minnesota Timberwolves"}]}]}
def espn(route):
    u=route.request.url
    if "apis/search/v2" in u: return j(route,SEARCH)
    if "/athletes/" in u: return j(route,{"athlete":{"displayName":"X","team":{"id":"6" if "3114727" in u else "16","displayName":"Edmonton Oilers" if "3114727" in u else "Minnesota Timberwolves"}}})
    return j(route,{"events":[],"articles":[],"children":[]})
step=0
def shot(pg,name,full=False):
    global step; step+=1
    pg.locator("#lt").screenshot(path=f"{OUT}/{step:02d}_{name}_{W}{'_'+THEME if THEME!='light' else ''}.png")
def sumtext(pg): return " | ".join(pg.locator("#ltSum span").all_inner_texts())
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(**{**p.devices["iPhone 13"],"viewport":{"width":W,"height":844}}); pg=ctx.new_page(); errs=[]
    pg.on("pageerror",lambda e: errs.append(str(e)))
    pg.route(re.compile(r"cdn\.jsdelivr\.net/npm/@supabase.*"),lambda r: r.fulfill(path=LIB,content_type="application/javascript"))
    pg.route(re.compile(r".*supabase\.co/.*"),sbh); pg.route(re.compile(r".*espn\.com/.*"),espn)
    pg.route(re.compile(r".*espncdn\.com/.*"),lambda r: r.fulfill(status=200,content_type="image/svg+xml",body='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="#124734"/></svg>'))
    pg.goto("http://localhost:8873/"); pg.wait_for_selector("#pwForm")
    pg.fill("#email","me@example.com"); pg.fill("#password","rightpass1"); pg.click("#go"); pg.wait_for_timeout(2500)
    if not FIRST:
        pg.locator("nav >> text=My Teams").first.click(); pg.wait_for_timeout(1200)
    R=[]
    def check(name,cond,extra=""): R.append(("PASS" if cond else "FAIL")+f"  {name} {extra}")
    if FIRST:
        check("first-time: panel open by default", pg.locator("#ltPanel").is_visible())
        shot(pg,"first_time")
    else:
        check("closed summary", sumtext(pg)=="NFL, NHL, MLB +2 | Wild, Golden Gophers, Twins +2 | ★ Kaprizov, Boldy", sumtext(pg))
        check("panel closed at start", not pg.locator("#ltPanel").is_visible())
        shot(pg,"closed")
        pg.click("#ltBtn"); pg.wait_for_timeout(1800)
        txt=pg.locator("#ltList").inner_text()
        check("groups shown", all(x in txt.upper() for x in ["PRO","COLLEGE","GOLF, RACING, FIGHTING"]))
        check("Wild under NHL", "Minnesota Wild" in txt)
        check("player line + injury", "2 G" in txt and "day-to-day" in txt.lower(), repr(txt[txt.find("Kirill"):txt.find("Kirill")+160]))
        check("stars exclude followed (Hughes yes, Kaprizov no)", "Quinn Hughes" in txt and txt.count("Kirill Kaprizov")==1)
        check("golf quick picks, not chosen Scheffler", "＋ Rory McIlroy" in txt and "＋ Scottie Scheffler" not in txt)
        check("F1 off: no F1 quick picks", "Max Verstappen" not in txt)
        check("Gophers in both CFB? (CFB off) no; Men's College Hockey yes", txt.count("Minnesota Golden Gophers")==1)
        pg.locator("#ltPanel").screenshot(path=f"{OUT}/{step+1:02d}_open_{W}{'_'+THEME if THEME!='light' else ''}.png"); step+=1
        # uncheck NHL
        n0=len(writes); pg.click("[data-lt-lg=nhl]"); pg.wait_for_timeout(500)
        txt=pg.locator("#ltList").inner_text()
        check("uncheck NHL hides Wild + players", "Minnesota Wild" not in txt and "Matt Boldy" not in txt)
        check("uncheck NHL saved", len(writes)>n0 and "nhl" not in writes[-1].get("leagues",[]) and "Minnesota Wild" in writes[-1].get("favorite_teams",[]), str(writes[-1:]))
        check("summary drops Wild + players", "Wild" not in sumtext(pg) and "Kaprizov" not in sumtext(pg), sumtext(pg))
        pg.click("[data-lt-lg=nhl]"); pg.wait_for_timeout(500)
        check("re-check NHL brings Wild back", "Minnesota Wild" in pg.locator("#ltList").inner_text() and "nhl" in writes[-1]["leagues"])
        # remove Twins, then undo
        pg.click("[data-lt-rm='Minnesota Twins']"); pg.wait_for_timeout(600)
        check("remove Twins saved", "Minnesota Twins" not in writes[-1]["favorite_teams"])
        pg.click(".toast-undo"); pg.wait_for_timeout(600)
        check("undo brings Twins back", "Minnesota Twins" in writes[-1]["favorite_teams"])
        # add a CFB team: check CFB, add via conference + select
        pg.click("[data-lt-lg=cfb]"); pg.wait_for_timeout(400)
        check("CFB on shows Gophers there too", pg.locator("#ltList").inner_text().count("Minnesota Golden Gophers")==2)
        pg.click("[data-lt-add=cfb]"); pg.wait_for_timeout(300)
        pg.select_option("#ltConf","SEC"); pg.wait_for_timeout(300)
        opts=pg.locator("#ltPick option").all_inner_texts()
        check("conference filter", opts[1:]==["Auburn Tigers"], str(opts))
        pg.locator("#ltPanel").screenshot(path=f"{OUT}/{step+1:02d}_addbox_{W}.png"); step+=1
        pg.select_option("#ltPick","Auburn Tigers"); pg.wait_for_timeout(600)
        check("add Auburn saved", "Auburn Tigers" in writes[-1]["favorite_teams"])
        # star follow
        pg.click("[data-lt-star='nhl:4320548']"); pg.wait_for_timeout(900)
        fp=[w for w in writes if "favorite_players" in w][-1]["favorite_players"]
        check("star follow Hughes saved", any(x["id"]=="4320548" and x["team_id"]=="30" for x in fp))
        # alert choice
        pg.select_option("[data-lt-alert='nhl:4565233']","all"); pg.wait_for_timeout(600)
        fp=[w for w in writes if "favorite_players" in w][-1]["favorite_players"]
        check("Boldy alerts=all saved", any(x["id"]=="4565233" and x.get("alerts")=="all" for x in fp) and all(x.get("alerts") in (None,"big") for x in fp if x["id"]!="4565233"))
        # unfollow Hughes
        pg.click("[data-lt-unf='nhl:4320548']"); pg.wait_for_timeout(700)
        fp=[w for w in writes if "favorite_players" in w][-1]["favorite_players"]
        check("unfollow Hughes", not any(x["id"]=="4320548" for x in fp))
        # search: follow an NBA player (NBA off) -> NBA turns on
        pg.fill("#teamSearch","edwards"); pg.wait_for_timeout(1300)
        res=pg.locator("#results").inner_text()
        check("search shows players", "Anthony Edwards" in res and "☆ Follow" in res, res.replace("\n"," / ")[:200])
        pg.locator("#ltPanel").screenshot(path=f"{OUT}/{step+1:02d}_search_{W}.png"); step+=1
        pg.click("[data-espnpl='1']"); pg.wait_for_timeout(1200)
        lgw=[w for w in writes if "leagues" in w and "favorite_teams" not in w]
        check("following NBA player turns on NBA", bool(lgw) and "nba" in lgw[-1]["leagues"], str(lgw[-1:]))
        check("Edwards under NBA", "Anthony Edwards" in pg.locator("#ltList").inner_text())
        # keep at least one league
        cur=[x for x in writes if "leagues" in x][-1]["leagues"]
        for k in cur[:-1]: pg.click(f"[data-lt-lg={k}]"); pg.wait_for_timeout(250)
        nW=len(writes); pg.click(f"[data-lt-lg={cur[-1]}]"); pg.wait_for_timeout(400)
        check("can't uncheck the last league", pg.locator(f"[data-lt-lg={cur[-1]}]").get_attribute("aria-checked")=="true" and len(writes)==nW)
        pg.click("#ltDone"); pg.wait_for_timeout(300)
        check("Done closes", not pg.locator("#ltPanel").is_visible())
    print("\n".join(R)); print("page errors:", errs)
    b.close()
srv.terminate()
