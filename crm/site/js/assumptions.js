// crm/API.md 沒寫清楚、畫面先自己決定的地方：全部集中在這一個檔
// 後端做法不一樣時，只要改這裡（每一條都寫在給上層的報告裡）

export const ASSUME = {
  // 1. 匯入的檔名放在標頭 X-File-Name：標頭不能直接放中文，所以用 encodeURIComponent 編碼，後端要 decodeURIComponent
  fileNameHeader: (name) => encodeURIComponent(name),

  // 2. 提交匯入時 processed 是「這一次處理了幾筆」（後端 imports.rs 每段回這一段的筆數），畫面自己加總
  commitProcessedIsCumulative: false,

  // 3. 整批不收的匯入：後端可能回 200＋status "rejected"，也可能回 4xx 錯誤但內容就是報告；兩種都當報告顯示
  reportFromError(err) {
    const b = err && err.body;
    if (b && (b.batch_issues || b.summary || b.status === 'rejected')) return { status: 'rejected', ...b };
    return null;
  },

  // 4. 系統通知的 detail 可能是一句話，也可能是一個物件：物件就逐項列出
  // 5. 解除不再聯絡：提出的人不能核准。用 requested_by（提出人的編號）比對來藏「核准」鈕（後端本來就會擋）
  canApproveLift: (lift, me) => !!lift && !!me && lift.requested_by !== me.id,

  // 6. 沒有內容的 POST（登出、送出、取消…）不帶 body，只帶 X-CRM: 1
  // 7. 語言：這台電腦選過就以這台為準；沒選過才用帳號存的語言（見 state.js loadMe）

  // 8. 交接狀態 handoff_status 只寫了 none：其他值查字典 handoff.*，查不到原樣顯示
  handoffKnown: ['none', 'sent', 'activated', 'suspended'],

  // 9. 首頁「待人工確認對應」沒有對應的名單篩選參數：帶 review_match=1 過去（後端不認得會忽略，名單就顯示全部）
  reviewMatchQuery: 'review_match=1',

  // 10. 首頁「草稿」沒有草稿清單 API：點了帶到外聯工作台
  draftsHref: '#/workbench',

  // 11. 稽核的 actor 參數傳使用者編號
  auditActor: (user) => String(user.id),

  // 12. 首頁的待辦數字（跟進到期、逾期…）算的是「我的」，所以連過去的名單都帶 owner=me
  todoOwner: 'me',

  // 13. 批次動作被擋的 code：先查不再聯絡／守衛／錯誤字典，查不到原樣顯示（見 domain.js codeText）
};
