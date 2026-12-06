//! D1 的小工具：參數、查詢、整批（整批就是一個交易）。
//! 數字一律用 JS 的 number 綁（不用 BigInt）；讀出來的列是 JSON 物件。

use serde_json::{Map, Value};
use wasm_bindgen::JsValue;
use worker::{D1Database, D1PreparedStatement, D1Result, Result};

pub type Row = Map<String, Value>;

#[derive(Debug, Clone)]
pub enum P {
    Null,
    I(i64),
    F(f64),
    S(String),
}

impl P {
    pub fn js(&self) -> JsValue {
        match self {
            P::Null => JsValue::NULL,
            P::I(v) => JsValue::from_f64(*v as f64),
            P::F(v) => JsValue::from_f64(*v),
            P::S(s) => JsValue::from_str(s),
        }
    }
}

impl From<i64> for P {
    fn from(v: i64) -> Self {
        P::I(v)
    }
}
impl From<i32> for P {
    fn from(v: i32) -> Self {
        P::I(v as i64)
    }
}
impl From<u32> for P {
    fn from(v: u32) -> Self {
        P::I(v as i64)
    }
}
impl From<usize> for P {
    fn from(v: usize) -> Self {
        P::I(v as i64)
    }
}
impl From<f64> for P {
    fn from(v: f64) -> Self {
        P::F(v)
    }
}
impl From<bool> for P {
    fn from(v: bool) -> Self {
        P::I(v as i64)
    }
}
impl From<&str> for P {
    fn from(v: &str) -> Self {
        P::S(v.to_string())
    }
}
impl From<String> for P {
    fn from(v: String) -> Self {
        P::S(v)
    }
}
impl From<&String> for P {
    fn from(v: &String) -> Self {
        P::S(v.clone())
    }
}
impl From<&Value> for P {
    fn from(v: &Value) -> Self {
        match v {
            Value::Null => P::Null,
            Value::Bool(b) => P::I(*b as i64),
            Value::Number(n) => match n.as_i64() {
                Some(i) => P::I(i),
                None => P::F(n.as_f64().unwrap_or(0.0)),
            },
            Value::String(s) => P::S(s.clone()),
            other => P::S(other.to_string()),
        }
    }
}
impl From<Value> for P {
    fn from(v: Value) -> Self {
        P::from(&v)
    }
}
impl<T: Into<P>> From<Option<T>> for P {
    fn from(v: Option<T>) -> Self {
        v.map(Into::into).unwrap_or(P::Null)
    }
}

/// 參數清單：`p![a, b, c]`
#[macro_export]
macro_rules! p {
    () => { Vec::<$crate::db::P>::new() };
    ($($x:expr),+ $(,)?) => { vec![$($crate::db::P::from($x)),+] };
}

/// JSON 陣列當成一個參數（配 `json_each(?)` 用）
pub fn json_param<T: serde::Serialize>(v: &T) -> P {
    P::S(serde_json::to_string(v).unwrap_or_else(|_| "[]".into()))
}

pub fn stmt(db: &D1Database, sql: &str, params: Vec<P>) -> Result<D1PreparedStatement> {
    let st = db.prepare(sql);
    if params.is_empty() {
        return Ok(st);
    }
    let vals: Vec<JsValue> = params.iter().map(P::js).collect();
    st.bind(&vals)
}

fn check(r: &D1Result) -> Result<()> {
    match r.error() {
        Some(e) => Err(worker::Error::RustError(e)),
        None => Ok(()),
    }
}

pub fn rows(r: &D1Result) -> Result<Vec<Row>> {
    check(r)?;
    r.results::<Row>()
}

pub async fn all(db: &D1Database, sql: &str, params: Vec<P>) -> Result<Vec<Row>> {
    let r = stmt(db, sql, params)?.all().await?;
    rows(&r)
}

pub async fn first(db: &D1Database, sql: &str, params: Vec<P>) -> Result<Option<Row>> {
    Ok(all(db, sql, params).await?.into_iter().next())
}

/// 單一數字（COUNT 之類）
pub async fn scalar(db: &D1Database, sql: &str, params: Vec<P>) -> Result<i64> {
    let r = first(db, sql, params).await?;
    Ok(r.and_then(|m| m.values().next().and_then(as_i64)).unwrap_or(0))
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Done {
    pub changes: i64,
    pub last_row_id: i64,
}

pub fn done(r: &D1Result) -> Result<Done> {
    check(r)?;
    let meta = r.meta()?;
    Ok(match meta {
        Some(m) => Done { changes: m.changes.unwrap_or(0) as i64, last_row_id: m.last_row_id.unwrap_or(0) },
        None => Done::default(),
    })
}

pub async fn run(db: &D1Database, sql: &str, params: Vec<P>) -> Result<Done> {
    let r = stmt(db, sql, params)?.run().await?;
    done(&r)
}

/// 整批（同一個交易）；任何一句失敗整批都不算
pub async fn batch(db: &D1Database, stmts: Vec<D1PreparedStatement>) -> Result<Vec<D1Result>> {
    if stmts.is_empty() {
        return Ok(vec![]);
    }
    let res = db.batch(stmts).await?;
    for r in &res {
        check(r)?;
    }
    Ok(res)
}

pub fn as_i64(v: &Value) -> Option<i64> {
    match v {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
        Value::String(s) => s.parse().ok(),
        Value::Bool(b) => Some(*b as i64),
        _ => None,
    }
}

/// 讀列的小工具
pub trait RowExt {
    fn v(&self, k: &str) -> Value;
    fn i(&self, k: &str) -> i64;
    fn oi(&self, k: &str) -> Option<i64>;
    fn f(&self, k: &str) -> Option<f64>;
    fn s(&self, k: &str) -> String;
    fn os(&self, k: &str) -> Option<String>;
    fn b(&self, k: &str) -> bool;
    /// 存成 JSON 文字的欄位
    fn j(&self, k: &str) -> Value;
}

impl RowExt for Row {
    fn v(&self, k: &str) -> Value {
        self.get(k).cloned().unwrap_or(Value::Null)
    }
    fn i(&self, k: &str) -> i64 {
        self.oi(k).unwrap_or(0)
    }
    fn oi(&self, k: &str) -> Option<i64> {
        self.get(k).and_then(as_i64)
    }
    fn f(&self, k: &str) -> Option<f64> {
        self.get(k).and_then(Value::as_f64)
    }
    fn s(&self, k: &str) -> String {
        self.os(k).unwrap_or_default()
    }
    fn os(&self, k: &str) -> Option<String> {
        match self.get(k) {
            Some(Value::String(s)) => Some(s.clone()),
            Some(Value::Null) | None => None,
            Some(other) => Some(other.to_string()),
        }
    }
    fn b(&self, k: &str) -> bool {
        self.oi(k).map(|x| x != 0).unwrap_or(false)
    }
    fn j(&self, k: &str) -> Value {
        match self.get(k) {
            Some(Value::String(s)) => serde_json::from_str(s).unwrap_or(Value::Null),
            Some(v @ (Value::Array(_) | Value::Object(_))) => v.clone(),
            _ => Value::Null,
        }
    }
}

/// 錯誤訊息的文字（找觸發器的代碼、UNIQUE 之類用）
pub fn err_text(e: &worker::Error) -> String {
    format!("{e}")
}
