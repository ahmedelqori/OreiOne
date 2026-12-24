#!/usr/bin/env python3
"""A pretend `sf` for release_e2e.rs: each org is a folder of Apex classes next
to this file, ORGS/<username>/<Name>.cls, and a deploy changes it at once."""
import json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
a = sys.argv[1:]
flag = lambda n: a[a.index(n) + 1] if n in a else None
org = lambda: os.path.join(HERE, "orgs", flag("--target-org"))


def say(result):
    print(json.dumps({"status": 0, "result": result}))
    sys.exit(0)


def names(manifest):
    return re.findall(r"<members>(.*?)</members>", open(manifest).read())


cmd = " ".join(a[:3])
with open(os.path.join(HERE, "calls.log"), "a") as f:
    f.write(" ".join(a) + "\n")

if cmd == "org list metadata":
    say([{"fullName": f[:-4], "lastModifiedByName": "Dana", "lastModifiedDate": "2026-12-01T00:00:00.000Z", "manageableState": "unmanaged"} for f in sorted(os.listdir(org()))])
elif cmd == "project retrieve start":
    if os.path.exists(os.path.join(HERE, "retrieve-fails")):
        say({"status": "Failed", "errorMessage": "UNKNOWN_EXCEPTION"})
    out = os.path.join(flag("--target-metadata-dir"), "unpackaged")
    os.makedirs(os.path.join(out, "classes"))
    open(os.path.join(out, "package.xml"), "w").write("<Package/>")
    lost = []
    for n in names(flag("--manifest")):
        p = os.path.join(org(), n + ".cls")
        if os.path.exists(p):
            open(os.path.join(out, "classes", n + ".cls"), "w").write(open(p).read())
        else:
            lost.append({"problem": f"Entity of type 'ApexClass' named '{n}' cannot be found"})
    say({"status": "Succeeded", "messages": lost})
elif cmd == "project convert mdapi":
    src, out = os.path.join(flag("--root-dir"), "classes"), os.path.join(flag("--output-dir"), "main/default/classes")
    os.makedirs(out)
    tags = []
    for f in os.listdir(src):
        open(os.path.join(out, f), "w").write(open(os.path.join(src, f)).read())
        tags.append({"type": "ApexClass", "fullName": f[:-4], "filePath": os.path.join(out, f)})
    say(tags)
elif cmd == "project convert source":
    out = os.path.join(flag("--output-dir"), "classes")
    os.makedirs(out)
    for d, _, files in os.walk(flag("--root-dir")):
        for f in files:
            if f.endswith(".cls"):
                open(os.path.join(out, f), "w").write(open(os.path.join(d, f)).read())
    say({"location": out})
elif cmd == "project deploy start":
    if "--dry-run" not in a:
        for n in names(flag("--manifest")):
            f = os.path.join("force-app/main/default/classes", n + ".cls")
            open(os.path.join(org(), n + ".cls"), "w").write(open(f).read())
        if "--post-destructive-changes" in a:
            for n in names(flag("--post-destructive-changes")):
                os.remove(os.path.join(org(), n + ".cls"))
    say({"id": "0Af000000000001AAA", "status": "Queued"})
elif cmd == "api request rest":
    say({"id": "0Af000000000001AAA", "deployResult": {"status": "Succeeded", "done": True}})
elif cmd.startswith("data query"):
    prod = "prod" in flag("--target-org")
    say({"records": [{"Id": "00D" + ("%012d" % (sum(map(ord, flag("--target-org"))))), "Name": "Acme", "IsSandbox": not prod, "OrganizationType": "Enterprise Edition", "TrialExpirationDate": None}]})
print(json.dumps({"status": 1, "name": "Unexpected", "message": " ".join(a)}))
sys.exit(1)
