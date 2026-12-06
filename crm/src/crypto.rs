//! 密碼雜湊（argon2id）、兩步驟（TOTP）、加密（AES-GCM）、雜湊（HMAC-SHA256）、亂數與編碼。
//! 鑰匙：雜湊用的鹽與兩步驟密鑰的鑰匙，上架時由 crm/tools/deploy.sh 從鑰匙圈帶進建置（規劃書第 7 節），
//! 不用 Cloudflare 的密鑰設定。本機開發沒帶鑰匙時用固定的開發用鑰匙，正式環境沒有鑰匙就拒絕服務。

use aes_gcm::Aes256Gcm;
use aes_gcm::aead::Aead;
use hmac::{Hmac, KeyInit, Mac};
use sha1::Sha1;
use sha2::{Digest, Sha256};

// ───── 鑰匙 ─────

const HASH_SALT_HEX: Option<&str> = option_env!("CRM_HASH_SALT");
const TOTP_KEY_HEX: Option<&str> = option_env!("CRM_TOTP_KEY");
const DEV_HASH_SALT: &[u8] = b"oo-crm dev hash salt - not for production use!!";
const DEV_TOTP_KEY: [u8; 32] = *b"oo-crm dev totp key - local only";

/// 建置時有沒有帶正式的鑰匙
pub fn keys_configured() -> bool {
    HASH_SALT_HEX.and_then(|h| hex_decode(h)).map(|k| k.len() >= 32).unwrap_or(false)
        && TOTP_KEY_HEX.and_then(|h| hex_decode(h)).map(|k| k.len() == 32).unwrap_or(false)
}

fn hash_salt() -> Vec<u8> {
    match HASH_SALT_HEX.and_then(hex_decode) {
        Some(k) if k.len() >= 32 => k,
        _ => DEV_HASH_SALT.to_vec(),
    }
}

fn totp_key() -> [u8; 32] {
    match TOTP_KEY_HEX.and_then(hex_decode) {
        Some(k) if k.len() == 32 => {
            let mut out = [0u8; 32];
            out.copy_from_slice(&k);
            out
        }
        _ => DEV_TOTP_KEY,
    }
}

// ───── 時間與亂數 ─────

#[cfg(target_arch = "wasm32")]
pub fn now_ms() -> i64 {
    js_sys::Date::now() as i64
}

#[cfg(not(target_arch = "wasm32"))]
pub fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

#[cfg(target_arch = "wasm32")]
pub fn random_bytes(n: usize) -> Vec<u8> {
    use wasm_bindgen::JsCast;
    let arr = js_sys::Uint8Array::new_with_length(n as u32);
    let crypto = js_sys::Reflect::get(&js_sys::global(), &"crypto".into()).expect("沒有 crypto");
    let f: js_sys::Function =
        js_sys::Reflect::get(&crypto, &"getRandomValues".into()).expect("沒有 getRandomValues").unchecked_into();
    f.call1(&crypto, &arr).expect("getRandomValues 失敗");
    arr.to_vec()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn random_bytes(n: usize) -> Vec<u8> {
    use std::io::Read;
    let mut v = vec![0u8; n];
    std::fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut v)).expect("讀不到 /dev/urandom");
    v
}

/// 一次性連結、登入狀態、退訂連結用的隨機字串（32 位元組，網址安全的 base64）
pub fn token() -> String {
    b64url_encode(&random_bytes(32))
}

/// 每個請求的編號（稽核、交易標記用）
pub fn request_id() -> String {
    hex_encode(&random_bytes(12))
}

// ───── 雜湊 ─────

pub fn sha256_hex(data: &[u8]) -> String {
    hex_encode(&Sha256::digest(data))
}

/// 聯絡方式與帳號的雜湊（比對不再聯絡、查重用）
pub fn ident_hash(identifier: &str) -> String {
    let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(&hash_salt()).expect("HMAC 金鑰長度");
    mac.update(identifier.as_bytes());
    hex_encode(&mac.finalize().into_bytes())
}

pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

// ───── 密碼（argon2id，OWASP 建議值：19 MiB、2 次、1 條）─────

const ARGON_M: u32 = 19 * 1024;
const ARGON_T: u32 = 2;
const ARGON_P: u32 = 1;

fn argon(m: u32, t: u32, p: u32) -> Option<argon2::Argon2<'static>> {
    let params = argon2::Params::new(m, t, p, Some(32)).ok()?;
    Some(argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params))
}

/// 回傳 PHC 格式：$argon2id$v=19$m=19456,t=2,p=1$鹽$雜湊
pub fn hash_password(password: &str) -> String {
    let salt = random_bytes(16);
    let mut out = [0u8; 32];
    argon(ARGON_M, ARGON_T, ARGON_P)
        .expect("argon2 參數")
        .hash_password_into(password.as_bytes(), &salt, &mut out)
        .expect("argon2 失敗");
    format!(
        "$argon2id$v=19$m={ARGON_M},t={ARGON_T},p={ARGON_P}${}${}",
        b64_encode_nopad(&salt),
        b64_encode_nopad(&out)
    )
}

pub fn verify_password(password: &str, phc: &str) -> bool {
    let parts: Vec<&str> = phc.split('$').collect();
    // ["", "argon2id", "v=19", "m=..,t=..,p=..", salt, hash]
    if parts.len() != 6 || parts[1] != "argon2id" || parts[2] != "v=19" {
        return false;
    }
    let mut m = 0;
    let mut t = 0;
    let mut p = 0;
    for kv in parts[3].split(',') {
        let mut it = kv.splitn(2, '=');
        let (k, v) = (it.next().unwrap_or(""), it.next().unwrap_or("").parse::<u32>().unwrap_or(0));
        match k {
            "m" => m = v,
            "t" => t = v,
            "p" => p = v,
            _ => return false,
        }
    }
    let (Some(salt), Some(expected)) = (b64_decode(parts[4]), b64_decode(parts[5])) else { return false };
    if expected.is_empty() || expected.len() > 64 || !(8..=1024 * 1024).contains(&m) || !(1..=10).contains(&t) || p != 1 {
        return false;
    }
    let Ok(params) = argon2::Params::new(m, t, p, Some(expected.len())) else { return false };
    let a = argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params);
    let mut out = vec![0u8; expected.len()];
    if a.hash_password_into(password.as_bytes(), &salt, &mut out).is_err() {
        return false;
    }
    ct_eq(&out, &expected)
}

/// 密碼規則：至少 12 個字，最多 200 個字
pub fn password_ok(password: &str) -> bool {
    let n = password.chars().count();
    (12..=200).contains(&n)
}

// ───── 兩步驟（TOTP，RFC 6238：SHA-1、6 位數、30 秒）─────

pub fn totp_code(secret: &[u8], step: u64) -> u32 {
    let mut mac = <Hmac<Sha1> as KeyInit>::new_from_slice(secret).expect("HMAC 金鑰長度");
    mac.update(&step.to_be_bytes());
    let h = mac.finalize().into_bytes();
    let off = (h[h.len() - 1] & 0x0f) as usize;
    let bin = ((h[off] as u32 & 0x7f) << 24) | ((h[off + 1] as u32) << 16) | ((h[off + 2] as u32) << 8) | (h[off + 3] as u32);
    bin % 1_000_000
}

/// 對了回傳用掉的時間格（拿來擋重複使用）；容許前後各一格
pub fn verify_totp(secret: &[u8], code: &str, now_ms: i64, last_step: i64) -> Option<i64> {
    let code: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    if code.len() != 6 || !code.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let want: u32 = code.parse().ok()?;
    let step = now_ms.div_euclid(30_000);
    for s in [step - 1, step, step + 1] {
        if s > last_step && s >= 0 && totp_code(secret, s as u64) == want {
            return Some(s);
        }
    }
    None
}

pub fn new_totp_secret() -> Vec<u8> {
    random_bytes(20)
}

pub fn otpauth_uri(secret: &[u8], email: &str) -> String {
    let issuer = "desk.example.net";
    format!(
        "otpauth://totp/{}:{}?secret={}&issuer={}&algorithm=SHA1&digits=6&period=30",
        url_encode(issuer),
        url_encode(email),
        base32_encode(secret),
        url_encode(issuer)
    )
}

/// 兩步驟密鑰加密存放：base64(nonce 12 位元組 ‖ 密文)
pub fn seal_totp_secret(secret: &[u8]) -> String {
    let cipher = Aes256Gcm::new_from_slice(&totp_key()).expect("AES 金鑰長度");
    let nonce_bytes = random_bytes(12);
    let nonce = aes_gcm::aead::Nonce::<Aes256Gcm>::try_from(&nonce_bytes[..]).expect("nonce 長度");
    let ct = cipher.encrypt(&nonce, secret).expect("加密失敗");
    let mut out = nonce_bytes;
    out.extend_from_slice(&ct);
    b64_encode(&out)
}

pub fn open_totp_secret(sealed: &str) -> Option<Vec<u8>> {
    let raw = b64_decode(sealed)?;
    if raw.len() < 12 + 16 {
        return None;
    }
    let cipher = Aes256Gcm::new_from_slice(&totp_key()).ok()?;
    let nonce = aes_gcm::aead::Nonce::<Aes256Gcm>::try_from(&raw[..12]).ok()?;
    cipher.decrypt(&nonce, &raw[12..]).ok()
}

/// 兩步驟設定畫面要的 QR code（SVG 文字）
pub fn qr_svg(text: &str) -> String {
    match qrcode::QrCode::new(text.as_bytes()) {
        Ok(code) => code
            .render::<qrcode::render::svg::Color>()
            .min_dimensions(200, 200)
            .quiet_zone(true)
            .dark_color(qrcode::render::svg::Color("#000000"))
            .light_color(qrcode::render::svg::Color("#ffffff"))
            .build()
            // 拿掉 XML 宣告，直接放進網頁
            .split_once("<svg")
            .map(|(_, rest)| format!("<svg{rest}"))
            .unwrap_or_default(),
        Err(_) => String::new(),
    }
}

// ───── 編碼 ─────

pub fn hex_encode(b: &[u8]) -> String {
    const H: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(b.len() * 2);
    for x in b {
        s.push(H[(x >> 4) as usize] as char);
        s.push(H[(x & 15) as usize] as char);
    }
    s
}

pub fn hex_decode(s: &str) -> Option<Vec<u8>> {
    let s = s.trim();
    if s.len() % 2 != 0 {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok()).collect()
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn b64_with(b: &[u8], table: &[u8; 64], pad: bool) -> String {
    let mut s = String::with_capacity(b.len().div_ceil(3) * 4);
    for chunk in b.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
        let chars = [(n >> 18) & 63, (n >> 12) & 63, (n >> 6) & 63, n & 63];
        let keep = chunk.len() + 1;
        for (i, c) in chars.iter().enumerate() {
            if i < keep {
                s.push(table[*c as usize] as char);
            } else if pad {
                s.push('=');
            }
        }
    }
    s
}

pub fn b64_encode(b: &[u8]) -> String {
    b64_with(b, B64, true)
}

pub fn b64_encode_nopad(b: &[u8]) -> String {
    b64_with(b, B64, false)
}

pub fn b64url_encode(b: &[u8]) -> String {
    b64_with(b, B64URL, false)
}

/// 標準或網址安全的 base64 都收，有沒有補 = 都可以
pub fn b64_decode(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let mut buf = 0u32;
    let mut bits = 0;
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' => break,
            _ => return None,
        };
        buf = buf << 6 | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
            buf &= (1 << bits) - 1;
        }
    }
    Some(out)
}

pub fn base32_encode(b: &[u8]) -> String {
    const A: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let mut s = String::new();
    let mut buf = 0u32;
    let mut bits = 0;
    for x in b {
        buf = buf << 8 | *x as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            s.push(A[((buf >> bits) & 31) as usize] as char);
        }
        buf &= (1 << bits) - 1;
    }
    if bits > 0 {
        s.push(A[((buf << (5 - bits)) & 31) as usize] as char);
    }
    s
}

pub fn url_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn totp_rfc6238_vectors() {
        // RFC 6238 附錄 B（SHA-1）：取後 6 位
        let secret = b"12345678901234567890";
        assert_eq!(totp_code(secret, 59 / 30), 287082);
        assert_eq!(totp_code(secret, 1111111109 / 30), 81804);
        assert_eq!(totp_code(secret, 1234567890 / 30), 5924);
        assert_eq!(totp_code(secret, 2000000000 / 30), 279037);
    }

    #[test]
    fn totp_window_and_replay() {
        let secret = b"12345678901234567890";
        let now = 1_234_567_890_000i64;
        let step = now / 30_000;
        let code = format!("{:06}", totp_code(secret, step as u64));
        assert_eq!(verify_totp(secret, &code, now, 0), Some(step));
        // 同一格不能再用一次
        assert_eq!(verify_totp(secret, &code, now, step), None);
        // 前一格還收、前兩格不收
        let prev = format!("{:06}", totp_code(secret, (step - 1) as u64));
        assert_eq!(verify_totp(secret, &prev, now, 0), Some(step - 1));
        let old = format!("{:06}", totp_code(secret, (step - 2) as u64));
        assert_eq!(verify_totp(secret, &old, now, 0), None);
        assert_eq!(verify_totp(secret, "12345", now, 0), None);
        assert_eq!(verify_totp(secret, "abcdef", now, 0), None);
    }

    #[test]
    fn password_round_trip() {
        let h = hash_password("correct horse battery");
        assert!(h.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"));
        assert!(verify_password("correct horse battery", &h));
        assert!(!verify_password("correct horse batterz", &h));
        assert!(!verify_password("x", "garbage"));
        assert!(password_ok("123456789012"));
        assert!(!password_ok("short"));
    }

    #[test]
    fn totp_secret_seal() {
        let s = new_totp_secret();
        let sealed = seal_totp_secret(&s);
        assert_eq!(open_totp_secret(&sealed), Some(s));
        assert_eq!(open_totp_secret("AAAA"), None);
    }

    #[test]
    fn encodings() {
        assert_eq!(b64_encode(b"hello"), "aGVsbG8=");
        assert_eq!(b64_encode_nopad(b"hello"), "aGVsbG8");
        assert_eq!(b64_decode("aGVsbG8=").unwrap(), b"hello");
        assert_eq!(b64_decode("aGVsbG8").unwrap(), b"hello");
        assert_eq!(base32_encode(b"12345678901234567890"), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        assert_eq!(hex_decode(&hex_encode(&[0, 255, 16])).unwrap(), vec![0, 255, 16]);
        assert_eq!(url_encode("a b@c"), "a%20b%40c");
        assert_eq!(token().len(), 43);
        assert!(qr_svg("otpauth://totp/x").starts_with("<svg"));
    }

    #[test]
    fn hashes_are_stable_and_keyed() {
        assert_eq!(ident_hash("email:a@b.c"), ident_hash("email:a@b.c"));
        assert_ne!(ident_hash("email:a@b.c"), ident_hash("email:a@b.d"));
        assert_eq!(ident_hash("x").len(), 64);
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
