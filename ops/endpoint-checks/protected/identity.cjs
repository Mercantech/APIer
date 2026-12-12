// Run only inside the disposable integration environment. The API trusts this CA for this run.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(process.argv[2]);
const caCert = path.join(root, "ca.crt");
const caKey = path.join(root, "ca.key");
const gitOpenSSL = path.join(process.env.ProgramFiles || "C:/Program Files", "Git", "usr", "bin", "openssl.exe");
const openssl = process.platform === "win32" && fs.existsSync(gitOpenSSL) ? gitOpenSSL : "openssl";
function runOpenSSL(args) {
  execFileSync(openssl, args, { stdio: ["ignore", "ignore", "pipe"], cwd: root });
}

function createServerCertificate(directory, hostnames) {
  const dest = path.join(root, directory);
  fs.mkdirSync(dest, { recursive: true });
  const csr = path.join(dest, "tls.csr");
  const key = path.join(dest, "tls.key");
  const extensions = path.join(dest, "extensions.cnf");
  runOpenSSL(["req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=" + hostnames[0],
    "-keyout", key, "-out", csr]);
  fs.writeFileSync(extensions, "basicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName="
    + hostnames.map(host => "DNS:" + host).join(",") + "\n");
  runOpenSSL(["x509", "-req", "-in", csr, "-CA", caCert, "-CAkey", caKey, "-set_serial",
    "0x" + crypto.randomBytes(16).toString("hex"), "-days", "1", "-sha256", "-extfile", extensions,
    "-out", path.join(dest, "tls.crt")]);
  fs.unlinkSync(csr);
  fs.unlinkSync(extensions);
}

runOpenSSL(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-sha256",
  "-subj", "/CN=Ephemeral endpoint checks", "-addext", "basicConstraints=critical,CA:TRUE",
  "-keyout", caKey, "-out", caCert]);
try {
  createServerCertificate("issuer", ["qa-identity"]);
  // Only the fixture service in the private CI network has the following DNS aliases.
  createServerCertificate("fixtures", ["fixtures", "rickandmortyapi.com", "swapi.info",
    "raw.githubusercontent.com", "raw.communitydragon.org"]);
} finally {
  fs.unlinkSync(caKey);
}

const issuer = "https://qa-identity";
const kid = crypto.randomUUID();
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid, use: "sig", alg: "RS256" };
const publish = (name, value) => fs.writeFileSync(path.join(root, "issuer", name), JSON.stringify(value));
publish("discovery.json", { issuer, jwks_uri: issuer + "/keys.json", id_token_signing_alg_values_supported: ["RS256"] });
publish("keys.json", { keys: [jwk] });
const b64 = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const claims = { iss: issuer, aud: "endpoint-checks", sub: crypto.randomUUID(), iat: now, nbf: now - 5, exp: now + 3600 };
const input = b64({ alg: "RS256", typ: "JWT", kid }) + "." + b64(claims);
const token = input + "." + crypto.sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url");
fs.writeFileSync(path.join(root, "mercantec.token"), token, { mode: 0o600 });
