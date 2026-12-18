import crypto from "node:crypto";

const S3_ENDPOINT = (process.env.S3_ENDPOINT || "https://s3.minds.io.vn").replace(/\/+$/, "");
const S3_BUCKET = process.env.S3_MEDIA_BUCKET || "mstudio-media";
const S3_ACCESS_KEY = (process.env.S3_ACCESS_KEY || "").trim();
const S3_SECRET_KEY = (process.env.S3_SECRET_KEY || "").trim();
const S3_REGION = process.env.S3_REGION || "us-east-1";

// Domains that block cross-origin hotlinking (CORP/403) or serve multi-MB unoptimized files
const MIRROR_HOST_PATTERNS = [
  "japantimes.co.jp",
  "media.wired.com",
  "cdn.arstechnica.net",
  "techcrunch.com",
];

function sha256Hex(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}

function getSigningKey(secretKey, dateStamp, region, service) {
  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, "aws4_request");
}

function extFromContentType(ct, fallbackUrl) {
  const lower = (ct || "").toLowerCase();
  if (lower.includes("webp")) return "webp";
  if (lower.includes("png")) return "png";
  if (lower.includes("avif")) return "avif";
  if (lower.includes("gif")) return "gif";
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  const m = fallbackUrl.match(/\.(webp|png|jpe?g|avif|gif)(?:[?#]|$)/i);
  return m ? m[1].toLowerCase().replace("jpeg", "jpg") : "jpg";
}

export function shouldMirrorImageUrl(url) {
  if (!S3_ACCESS_KEY || !S3_SECRET_KEY) return false;
  if (!url || !url.startsWith("http")) return false;
  if (url.startsWith(`${S3_ENDPOINT}/`)) return false;
  if (url.includes("images.unsplash.com")) return false;
  // Mirror external newsroom images to NAS S3 (Rule 24 Zero-R2 S3-on-NAS) to prevent 403 hotlink breaks
  return true;
}

export async function putObjectToMinio(objectKey, bodyBuffer, contentType) {
  const endpointUrl = new URL(S3_ENDPOINT);
  const host = endpointUrl.host;
  const canonicalUri = `/${S3_BUCKET}/${objectKey}`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(bodyBuffer);

  const canonicalHeaders =
    `content-type:${contentType}\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "content-type;host;x-amz-content-sha256;x-amz-date";

  const canonicalRequest = [
    "PUT",
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${S3_REGION}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const signingKey = getSigningKey(S3_SECRET_KEY, dateStamp, S3_REGION, "s3");
  const signature = crypto.createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${S3_ACCESS_KEY}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const uploadRes = await fetch(`${S3_ENDPOINT}${canonicalUri}`, {
    method: "PUT",
    headers: {
      "Content-Type": contentType,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      Authorization: authorization,
    },
    body: bodyBuffer,
    signal: AbortSignal.timeout(15000),
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => "");
    throw new Error(`MinIO PUT ${uploadRes.status}: ${errText.slice(0, 160)}`);
  }

  return `${S3_ENDPOINT}${canonicalUri}`;
}

/**
 * Mirrors an external image URL to MinIO S3 (`mstudio-media`) if it matches hotlink-blocked
 * or heavy external domains, returning the public CDN URL on `s3.minds.io.vn`.
 * Falls back gracefully to the original URL on error.
 */
export async function mirrorImageToMinio(rawUrl, options = {}) {
  const cleanUrl = rawUrl?.replace(/&amp;/g, "&").trim();
  if (!cleanUrl || !cleanUrl.startsWith("http")) return rawUrl;
  if (!options.force && !shouldMirrorImageUrl(cleanUrl)) return cleanUrl;

  try {
    // Upgrade low-res newsroom thumbnails (e.g. BBC 240px) to Discover-ready >= 1024px before mirroring
    let fetchUrl = cleanUrl;
    if (fetchUrl.includes("media.wired.com/photos/") && fetchUrl.includes("/master/pass/")) {
      fetchUrl = fetchUrl.replace("/master/pass/", "/master/w_1200,c_limit/");
    } else if (fetchUrl.includes("ichef.bbci.co.uk/ace/standard/")) {
      fetchUrl = fetchUrl.replace(/\/ace\/standard\/(?:240|320|480|624)\//i, "/ace/standard/1024/");
    } else if (fetchUrl.includes("ichef.bbci.co.uk/news/")) {
      fetchUrl = fetchUrl.replace(/\/news\/(?:240|320|480|624)\//i, "/news/1024/");
    }

    const sourceOrigin = (() => {
      try {
        return new URL(fetchUrl).origin + "/";
      } catch {
        return undefined;
      }
    })();

    let res = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        res = await fetch(fetchUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
            Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
            ...(sourceOrigin ? { Referer: sourceOrigin } : {}),
          },
          signal: AbortSignal.timeout(12000),
        });
        if (res.ok) break;
      } catch {
        if (attempt === 1) return cleanUrl;
      }
    }

    if (!res || !res.ok) return cleanUrl;

    const contentType = res.headers.get("content-type") || "image/jpeg";
    if (!contentType.startsWith("image/")) return cleanUrl;

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength < 256 || buf.byteLength > 5 * 1024 * 1024) {
      return cleanUrl;
    }

    const hash = sha256Hex(cleanUrl).slice(0, 16);
    const ext = extFromContentType(contentType, fetchUrl);
    const objectKey = `articles/${hash}.${ext}`;

    return await putObjectToMinio(objectKey, buf, contentType);
  } catch {
    return cleanUrl;
  }
}

export const mirrorImageToS3 = mirrorImageToMinio;
