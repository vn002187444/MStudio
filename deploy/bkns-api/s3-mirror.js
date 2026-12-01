import crypto from "node:crypto";

function hmacSha256(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}

function sha256Hex(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function getSignatureKey(secretKey, dateStamp, region, service) {
  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, "aws4_request");
}

/**
 * Mirrors an external image URL to MinIO S3 (s3.minds.io.vn/mstudio-media) using AWS SigV4.
 * Falls back to the original URL if S3 credentials are not configured or fetch/upload fails.
 */
export async function mirrorImageToS3(sourceUrl, options = {}) {
  if (!sourceUrl || !sourceUrl.startsWith("http")) return sourceUrl;

  const endpoint = (options.endpoint || process.env.S3_ENDPOINT || "https://s3.minds.io.vn").replace(/\/+$/, "");
  const bucket = options.bucket || process.env.S3_MEDIA_BUCKET || "mstudio-media";
  const accessKey = options.accessKey || process.env.S3_ACCESS_KEY;
  const secretKey = options.secretKey || process.env.S3_SECRET_KEY;

  // Already mirrored on our MinIO S3
  if (sourceUrl.startsWith(`${endpoint}/${bucket}/`)) {
    return sourceUrl;
  }

  if (!accessKey || !secretKey) {
    return sourceUrl;
  }

  try {
    const cleanUrl = sourceUrl.replace(/&amp;/g, "&").trim();
    const imgRes = await fetch(cleanUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
        "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!imgRes.ok) return sourceUrl;
    const contentType = imgRes.headers.get("content-type") || "image/jpeg";
    if (!contentType.startsWith("image/")) return sourceUrl;

    const buffer = Buffer.from(await imgRes.arrayBuffer());
    if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
      return sourceUrl;
    }

    const ext = contentType.includes("png")
      ? "png"
      : contentType.includes("webp")
      ? "webp"
      : contentType.includes("avif")
      ? "avif"
      : "jpg";
    const hash = sha256Hex(cleanUrl).slice(0, 20);
    const objectKey = `articles/${hash}.${ext}`;
    const targetUrl = new URL(`${endpoint}/${bucket}/${objectKey}`);

    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const region = "us-east-1";
    const service = "s3";
    const payloadHash = sha256Hex(buffer);

    const canonicalHeaders =
      `content-type:${contentType}\n` +
      `host:${targetUrl.host}\n` +
      `x-amz-content-sha256:${payloadHash}\n` +
      `x-amz-date:${amzDate}\n`;
    const signedHeaders = "content-type;host;x-amz-content-sha256;x-amz-date";
    const canonicalRequest = [
      "PUT",
      targetUrl.pathname,
      "",
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join("\n");

    const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join("\n");

    const signingKey = getSignatureKey(secretKey, dateStamp, region, service);
    const signature = crypto.createHmac("sha256", signingKey).update(stringToSign).digest("hex");
    const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const putRes = await fetch(targetUrl.toString(), {
      method: "PUT",
      headers: {
        "Content-Type": contentType,
        "x-amz-content-sha256": payloadHash,
        "x-amz-date": amzDate,
        "Authorization": authorization,
      },
      body: buffer,
      signal: AbortSignal.timeout(10000),
    });

    if (putRes.ok) {
      return targetUrl.toString();
    }
    return sourceUrl;
  } catch {
    return sourceUrl;
  }
}
