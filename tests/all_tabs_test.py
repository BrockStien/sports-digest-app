import json, re, subprocess, time, sys, os
from playwright.sync_api import sync_playwright
LIB=os.environ.get("SUPABASE_JS","/home/claude/tools/node_modules/@supabase/supabase-js/dist/umd/supabase.js")   # local copy of supabase-js (UMD)
APP=os.environ.get("APP_DIR", os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
W=int(os.environ.get("W","390")); THEME=os.environ.get("THEME","light"); FIRST=os.environ.get("FIRST")=="1"
srv=subprocess.Popen(["python3","-m","http.server","8872","-d",APP],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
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

# ---------------------------------------------------------------------------------------------------
# REQUIRED before every app release (project checklist). Opens every tab, changes leagues, teams and
# players in My Teams, then opens every tab again. Fails on any page error or a "hit a snag" screen.
# Added Dec 20 after a My Teams change broke the Schedule tab (state.sched set to null).
# Run: python3 tests/all_tabs_test.py   (needs Playwright; uses only mocked data, never the real database)
# ---------------------------------------------------------------------------------------------------
from playwright.sync_api import sync_playwright
fails=[]
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(**{**p.devices["iPhone 13"],"viewport":{"width":W,"height":844}}); pg=ctx.new_page(); errs=[]
    pg.on("pageerror",lambda e: errs.append(str(e)))
    pg.route(re.compile(r"cdn\.jsdelivr\.net/npm/@supabase.*"),lambda r: r.fulfill(path=LIB,content_type="application/javascript"))
    pg.route(re.compile(r".*supabase\.co/.*"),sbh); pg.route(re.compile(r".*espn\.com/.*"),espn)
    pg.route(re.compile(r".*espncdn\.com/.*"),lambda r: r.fulfill(status=200,content_type="image/svg+xml",body='<svg xmlns="http://www.w3.org/2000/svg"/>'))
    pg.goto("http://localhost:8872/"); pg.wait_for_selector("#pwForm")
    pg.fill("#email","me@example.com"); pg.fill("#password","rightpass1"); pg.click("#go"); pg.wait_for_timeout(2500)
    def ok(where):
        txt=pg.locator("#view").inner_text()
        bad=[e for e in errs]; errs.clear()
        if bad or "hit a snag" in txt or not txt.strip(): fails.append(f"{where}: errors={bad} blank={not txt.strip()} snag={'hit a snag' in txt}")
        print(("FAIL " if fails and fails[-1].startswith(where) else "ok   ")+where)
    def tab(name, wait=1500): pg.locator(f"nav >> text={name}").first.click(); pg.wait_for_timeout(wait)
    def all_tabs(label):
        tab("Games"); ok(f"{label} Games")
        tab("Schedule"); ok(f"{label} Schedule")
        if pg.locator("[data-sv=standings]").count(): pg.click("[data-sv=standings]"); pg.wait_for_timeout(1200); ok(f"{label} Standings"); pg.click("[data-sv=schedule]"); pg.wait_for_timeout(600)
        tab("News"); ok(f"{label} News")
        tab("Chat"); ok(f"{label} Chat")
        tab("My Teams"); ok(f"{label} My Teams")
        pg.click("#toSettings"); pg.wait_for_timeout(800); ok(f"{label} Settings")
    all_tabs("before:")
    # change things in My Teams
    tab("My Teams"); pg.click("#ltBtn"); pg.wait_for_timeout(1800)
    pg.click("[data-lt-lg=nba]"); pg.wait_for_timeout(600)
    pg.click("[data-lt-lg=nba]"); pg.wait_for_timeout(600)
    pg.click("[data-lt-star='nhl:4320548']"); pg.wait_for_timeout(900)
    pg.select_option("[data-lt-alert='nhl:4565233']","all"); pg.wait_for_timeout(600)
    pg.click("[data-lt-rm='Minnesota Twins']"); pg.wait_for_timeout(600)
    pg.click("[data-lt-qp=pga]"); pg.wait_for_timeout(600)
    ok("My Teams changes")
    all_tabs("after:")
    b.close()
srv.terminate()
print("\nALL TABS OK" if not fails else "\nFAILED:\n  " + "\n  ".join(fails))
sys.exit(1 if fails else 0)
