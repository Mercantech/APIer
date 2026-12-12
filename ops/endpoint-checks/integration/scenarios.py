"""Exercise real API contracts against the disposable loopback test stack."""
import http.client
import json
import time
from urllib.parse import urlsplit


class Checks:
    def __init__(self, base_url):
        target = urlsplit(base_url)
        if target.scheme != "http" or target.hostname != "127.0.0.1" or not target.port:
            raise ValueError("Integration checks require the random local Compose port")
        self.port = target.port
        self.results = []

    def op(self, operation, *, path=None, expected=200, body=None, headers=None, matches=None, location=None):
        method, route = operation.split(" ", 1)
        if path is None:
            path = route
        if not path.startswith("/") or path.startswith("//") or "{" in path:
            raise ValueError("A local request path is required")
        headers = dict(headers or {})
        payload = None
        if body is not None:
            headers.setdefault("Content-Type", "application/json")
            payload = json.dumps(body).encode()
        record = {"method": method, "route": route, "expected": expected, "status": None, "ok": False}
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=30)
        value = None
        try:
            started = time.perf_counter_ns()
            try:
                connection.request(method, path, body=payload, headers=headers)
                response = connection.getresponse()
                record["status"] = response.status
                raw = response.read()
            finally:
                record["durationMs"] = (time.perf_counter_ns() - started) // 1_000_000
            if response.status != expected:
                record["error"] = "Uventet HTTP-status"
            elif location and response.getheader("Location") != location:
                record["error"] = "Forkert omdirigering"
            else:
                value = json.loads(raw) if raw and "json" in response.getheader("Content-Type", "") else None
                if matches and not matches(value):
                    record["error"] = "Uventet indhold i svaret"
                else:
                    record["ok"] = True
        except Exception as error:
            # Bodies can contain passwords, tokens, private keys or student records.
            record["error"] = type(error).__name__
        finally:
            connection.close()
        self.results.append(record)
        print(f"{'PASS' if record['ok'] else 'FAIL'} {operation}: {record['status'] or 'connection failed'} "
              f"({record['durationMs']} ms)", flush=True)
        return value


def public_user(user):
    sensitive = {"hashedpassword", "salt", "passwordbackdoor", "password"}
    return isinstance(user, dict) and bool(user.get("id")) and not sensitive.intersection(k.lower() for k in user)


def exercise(checks, sql, seed_key, token, password):
    op = checks.op
    bearer = lambda value: {"Authorization": "Bearer " + value}
    seed = {"X-Seed-Key": seed_key}

    def users_and_games():
        register = {"username": "Alex", "email": "admin@example.invalid", "password": password}
        registered = op("POST /api/Users/register", expected=201, body=register, matches=public_user)
        if not registered:
            return
        user_id = registered["id"]
        # Provision this synthetic account as a legacy admin inside this project's DB.
        row = sql("""UPDATE "Users" SET "Roles" = ARRAY[0] WHERE "Email" = 'admin@example.invalid'
                     RETURNING ("PasswordBackdoor" = '')::text;""")
        if row != "true":
            checks.results[-1].update(ok=False, error="Registration stored a plaintext password")
        login = {"email": register["email"], "password": password}
        result = op("POST /api/Users/login", body=login, matches=lambda item: bool(item["token"]))
        if not result:
            return
        admin = bearer(result["token"])

        # Test profile edits against a legacy row whose original value must be preserved.
        sql("""UPDATE "Users" SET "PasswordBackdoor" = 'legacy-fixture' WHERE "Email" = 'admin@example.invalid';""")
        op("GET /api/Users", headers=admin, matches=lambda users: bool(users) and all(public_user(u) for u in users))
        op("GET /api/Users/{id}", path="/api/Users/" + user_id, headers=admin,
           matches=lambda item: public_user(item) and item["id"] == user_id)
        op("PUT /api/Users/{id}", path="/api/Users/" + user_id, expected=204, headers=admin,
           body={"id": user_id, "email": register["email"], "username": "Alex Updated", "passwordBackdoor": "untrusted"})
        if sql("""SELECT ("PasswordBackdoor" = 'legacy-fixture')::text FROM "Users" WHERE "Email" = 'admin@example.invalid';""") != "true":
            checks.results[-1].update(ok=False, error="Updating a profile altered legacy storage")
        op("POST /api/Users/login", body=login, matches=lambda item: bool(item["token"]))
        # Reuse the hash/salt of our own isolated fixture without emitting either value.
        pair = json.loads(sql("""SELECT json_build_array("HashedPassword", "Salt") FROM "Users" WHERE "Email" = 'admin@example.invalid';"""))
        invalid = {"username":"Rejected", "email":"invalid@example.invalid", "hashedPassword":"plaintext", "salt":pair[1]}
        op("POST /api/Users", expected=400, headers=admin, body=invalid)
        op("PUT /api/Users/{id}", path="/api/Users/" + user_id, expected=400, headers=admin, body={**invalid, "id":user_id})
        op("PUT /api/Users/{id}", path="/api/Users/" + user_id, expected=400, headers=admin,
           body={"id":user_id, "email":register["email"], "username":"Rejected", "hashedPassword":pair[0]})
        op("PUT /api/Users/{id}", path="/api/Users/" + user_id, expected=400, headers=admin,
           body={**invalid, "id":user_id, "hashedPassword":"", "salt":""})
        op("POST /api/Users/login", body=login, matches=lambda item: bool(item["token"]))
        created = op("POST /api/Users", headers=admin, expected=201, body={
            "username": "Student", "email": "student@example.invalid",
            "hashedPassword": pair[0], "salt": pair[1], "passwordBackdoor": "untrusted"
        }, matches=public_user)
        if created:
            if sql("""SELECT ("PasswordBackdoor" = '')::text FROM "Users" WHERE "Email" = 'student@example.invalid';""") != "true":
                checks.results[-1].update(ok=False, error="Admin creation stored plaintext")
            op("DELETE /api/Users/{id}", path="/api/Users/" + created["id"], headers=admin, expected=204)
            op("GET /api/Users/{id}", path="/api/Users/" + created["id"], headers=admin, expected=404)

        op("POST /api/Game/create", body={"name": "Testgame"}, headers=admin,
           matches=lambda game: game["name"] == "Testgame" and bool(game["id"]))
        op("POST /api/Game/highscore", headers=admin, body={"gameName": "Testgame", "userId": user_id, "score": 17},
           matches=lambda entry: entry["score"] == 17 and entry["userId"] == user_id)
        op("GET /api/Game/{gameName}/top10", path="/api/Game/Testgame/top10",
           matches=lambda rows: len(rows) == 1 and rows[0]["score"] == 17)
        op("GET /api/Game/score/{userId}", path="/api/Game/score/" + user_id, headers=admin,
           matches=lambda item: item["score"] == 17)
        op("GET /api/Game/top5/{userId}", path="/api/Game/top5/" + user_id, headers=admin,
           matches=lambda item: item["highscores"][0]["isRequestedUser"] and item["totalPlayers"] == 1)
        countries(admin)
        champions(admin)

    def countries(admin):
        maps = {"openStreetMaps": "https://example.invalid/map", "googleMaps": "https://example.invalid/map", "mapillary": []}
        flags = {"png": "", "svg": "", "alt": "Test"}
        country = {
            "name": {"common": "Checkland", "official": "Checkland", "nativeName": {}}, "status": "test",
            "cca2": "XC", "ccn3": "000", "cca3": "XCH", "capital": ["City"], "region": "Test",
            "tld": [], "borders": [], "languages": {}, "currencies": {}, "translations": {}, "altSpellings": [],
            "idd": {"root": "", "suffixes": []}, "latlng": [0,0], "demonyms": {"eng": {"f": "", "m": ""}},
            "maps": maps, "flags": flags, "flag": "", "car": {"side": "right", "signs": []}, "gini": {},
            "timezones": [], "continents": [], "coatOfArms": {}, "startOfWeek": "monday", "capitalInfo": {"latlng": []}
        }
        op("POST /api/Countries", headers=seed, body=country, expected=201, matches=lambda x: bool(x["id"]))
        other = dict(country, name={**country["name"], "common": "Second"})
        op("POST /api/Countries/bulk", body=[other], headers=seed, matches=lambda x: x["inserted"] == 1)
        op("PUT /api/Countries/name/{commonName}", path="/api/Countries/name/Checkland", headers=admin,
           body=dict(country, population=12), matches=lambda x: x["population"] == 12)
        op("PUT /api/Countries/mapillary", path="/api/Countries/mapillary?commonName=Checkland", headers=admin,
           body={"mapillary": ["123"]}, matches=lambda x: x["maps"]["mapillary"] == ["123"])

    def champions(admin):
        mercantec = bearer(token)
        key = op("POST /api/ApiKeys", headers=mercantec, body={"name": "Testkey"},
                 matches=lambda x: x["key"].startswith(x["keyPrefix"]))
        if not key:
            return
        header = {"X-Api-Key": key["key"]}
        op("GET /api/ApiKeys", headers=mercantec,
           matches=lambda rows: any(k["id"] == key["id"] for k in rows) and all("key" not in k for k in rows))
        op("POST /LeagueOfLegends/sync-images", headers=seed, matches=lambda x: x["checked"] == 0 and x["failed"] == 0)
        sample = {"name": "Fixture", "title": "First", "classes": ["Mage"], "releaseDate": "2021-01-01T00:00:00Z"}
        champ = op("POST /LeagueOfLegends", headers=admin, body=sample, expected=201,
                   matches=lambda x: x["name"] == "Fixture" and bool(x["id"]))
        op("POST /LeagueOfLegends/bulk", headers=seed, body=[dict(sample, name="Second")], matches=lambda x:x["inserted"] == 1)
        if champ:
            endpoint = "/LeagueOfLegends/" + champ["id"]
            op("PUT /LeagueOfLegends/{id}", path=endpoint, body=dict(champ, title="Updated"), headers=admin, expected=204)
            op("GET /LeagueOfLegends/{id}", path=endpoint, headers=header, matches=lambda x:x["title"] == "Updated")
            op("GET /LeagueOfLegends/name/{name}", path="/LeagueOfLegends/name/fixture", headers=header,
               matches=lambda x:x[0]["id"] == champ["id"])
            op("GET /LeagueOfLegends/class/{className}", path="/LeagueOfLegends/class/Mage", headers=header,
               matches=lambda x:len(x) == 2)
            op("GET /LeagueOfLegends/classes", headers=header, matches=lambda x:"Mage" in x)
            op("GET /LeagueOfLegends", headers=header, matches=lambda x:len(x) == 2)
            op("DELETE /LeagueOfLegends/{id}", path=endpoint, headers=admin, expected=204)
            op("GET /LeagueOfLegends/{id}", path=endpoint, headers=header, expected=404)
        op("DELETE /api/ApiKeys/{id}", path="/api/ApiKeys/" + key["id"], headers=mercantec, expected=204)
        op("GET /LeagueOfLegends", headers=header, expected=401)

    def quizzes():
        quiz = {"madeBy": "CI", "topic": "Fixture", "questions": [{"questionText":"Q", "options":["A","B"], "correctAnswerIndex":0}]}
        result = op("POST /api/StudentQuiz", body=quiz, expected=201, matches=lambda x:bool(x["secretKey"]) and bool(x["quiz"]["id"]))
        if not result:
            return
        quiz_id = result["quiz"]["id"]
        endpoint = "/api/StudentQuiz/" + quiz_id
        header = {"secret-key": result["secretKey"]}
        def public_quiz(item):
            return item["id"] == quiz_id and "secretKey" not in item
        op("GET /api/StudentQuiz/{id}", path=endpoint, matches=public_quiz)
        op("GET /api/StudentQuiz/topic/{topic}", path="/api/StudentQuiz/topic/Fixture", matches=lambda x:public_quiz(x[0]))
        op("GET /api/StudentQuiz/search", path="/api/StudentQuiz/search?keyword=Fixture", matches=lambda x:public_quiz(x[0]))
        op("GET /api/StudentQuiz/stats", matches=lambda x:any(e["topic"]=="Fixture" and e["count"]==1 for e in x))
        changes = dict(quiz, id=quiz_id, topic="Edited")
        patch = [{"op":"replace", "path":"/topic", "value":"Patched"}]
        wrong = {"secret-key":"not-this-quiz"}
        op("PUT /api/StudentQuiz/{id}", path=endpoint, headers=wrong, expected=401, body=changes)
        op("PATCH /api/StudentQuiz/{id}", path=endpoint, headers={**wrong, "Content-Type":"application/json-patch+json"}, expected=401, body=patch)
        op("DELETE /api/StudentQuiz/{id}", path=endpoint, headers=wrong, expected=401)
        op("PUT /api/StudentQuiz/{id}", path=endpoint, headers=header, expected=204, body=changes)
        op("GET /api/StudentQuiz/{id}", path=endpoint, matches=lambda x:public_quiz(x) and x["topic"]=="Edited")
        op("PATCH /api/StudentQuiz/{id}", path=endpoint, headers={**header, "Content-Type":"application/json-patch+json"},
           body=patch, matches=lambda x:public_quiz(x) and x["topic"]=="Patched")
        op("DELETE /api/StudentQuiz/{id}", path=endpoint, headers=header, expected=204)
        op("GET /api/StudentQuiz/{id}", path=endpoint, expected=404)

    def dataset_seeds():
        op("POST /api/RickAndMorty/seed", headers=seed, matches=lambda x:x["characters"] == x["episodes"] == x["locations"] == 1)
        op("POST /api/StarWars/seed", headers=seed, matches=lambda x:x["people"] == x["films"] == x["starships"] == 1)
        op("POST /api/Terraria/seed", headers=seed, matches=lambda x:x["items"] == x["recipes"] == x["bosses"] == 1)
        # Pre-existing complete rows exercise the idempotent Go seed path without downloading third-party data.
        sql("""INSERT INTO go_pokemon(id,name,hp) VALUES(1,'fixture',10);
               INSERT INTO go_mc_items(id,name,display_name) VALUES(1,'fixture','Fixture');""")
        op("POST /go/seed", headers=seed, matches=lambda x:x["pokemon"] == 1 and x["minecraft"]["items"] == 1 and not x["replace"])

    for scenario in (quizzes, dataset_seeds, users_and_games):
        try:
            scenario()
        except Exception as error:
            print(f"FAIL scenario {scenario.__name__}: {type(error).__name__}", flush=True)
            checks.results.append({"scenario":scenario.__name__, "ok":False, "error":type(error).__name__})
