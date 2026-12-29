/**
 * 会议开场人物介绍与主持人点名自动声纹认人引擎。
 *
 * 目标：彻底免去“会前让参会人逐一录 4 秒声纹”的繁琐步骤。
 * 只要参会人在会议开始阶段自然地做自我介绍（或由主持人点名发言），
 * 系统即自动提取姓名、职责标签与角色，并立即将当前说话人的 CAM++ 声纹槽位
 * 锁定为真实身份，同时回溯修正本场已记录的历史发言。
 *
 * @module koine-fde/speaker-intro
 */

const STOP_NAMES = new Set([
  '觉得', '认为', '想', '想要', '想问', '说', '说的', '指', '看', '看到', '听', '听到',
  '这边', '这里', '我们', '咱们', '大家', '各位', '这个', '那个', '这样', '那样',
  '一个', '负责', '主要', '目前', '现在', '已经', '刚', '刚刚', '今天', '明天',
  '赞同', '同意', '反对', '建议', '希望', '打算', '准备', '来', '去', '做', '用',
  '为了', '因为', '所以', '但是', '不过', '如果', '可以', '不能', '没有', '不是',
  '需要', '应该', '正在', '刚才', '之前', '之后', '问题', '需求', '系统', '接口',
  '订单', '字段', '模型', '一下', '什么', '怎么', '哪位', '谁', '他', '她', '它',
])

const CONTRACT_INTENT_RE = /(?:字段|接口|路由|模型|删除|去掉|移除|新增|加个|加上|增加|修改|改成|变更|必填|可选|可空|类型|兼容|撤回|保留|请求头|参数|权限|鉴权|超时|重试|报错|异常|\/[a-z0-9_-]+|`[^`]+`)/i

/** 判断当前名称是否仍属于系统自动分配的匿名声纹占位名。 */
export function isAnonymousSpeakerName(name) {
  const s = String(name ?? '').trim()
  if (!s) return true
  return /^(?:Speaker\s*[A-Za-z0-9]+|参会人\s*[A-Za-z0-9]+|说话人\s*[A-Za-z0-9]+|本地参会人|未知参会人)$/i.test(s)
}

/** 根据自我介绍或头衔文本推断 FDE 会议角色。 */
export function inferSpeakerRole(text = '') {
  const s = String(text ?? '')
  if (/(?:fde|前线|现场部署|交付工程)/i.test(s)) return 'fde'
  if (/(?:架构|后端|前端|研发|开发|服务端|客户端|工程|技术|算法|测试|qa|运维|sre|dba|java|go|python|node|工\b|工[，。、\s）)]|工$)/i.test(s)) {
    return 'engineer'
  }
  return 'business'
}

/** 清洗并提取简短职责/部门标签（用于拼装“王强（订单业务）”）。 */
function extractTitleTag(text = '') {
  const s = String(text ?? '')
  // 1. 显式“负责/做/来自/在 XX”
  const respMatch = /(?:主要)?(?:负责|主管|管|做|来自)\s*([\u4e00-\u9fa5A-Za-z0-9]{2,8}?)(?:这块|这边|方面|相关|业务|部门|团队|工作|的|，|。|,|\.|\s|$)/.exec(s)
  if (respMatch && respMatch[1]) {
    const raw = respMatch[1].replace(/^(?:的是|一下|一个)/, '').trim()
    if (raw.length >= 2 && raw.length <= 8 && !STOP_NAMES.has(raw)) {
      if (/(?:订单|支付|风控|财务|仓储|物流|会员|结算|营销|客服|供应链|商品|数据|安全|合规)/.test(raw) && !raw.endsWith('业务') && !raw.endsWith('研发')) {
        return raw
      }
      return raw
    }
  }
  // 2. 常见岗位关键词
  const rolePatterns = [
    /后端架构(?:师)?/, /前端架构(?:师)?/, /系统架构(?:师)?/, /架构师/,
    /后端(?:研发|开发)?/, /前端(?:研发|开发)?/, /服务端(?:研发|开发)?/,
    /产品经理/, /产品总监/, /产品负责人/, /业务负责人/, /项目经理/,
    /测试(?:工程|负责)?/, /算法(?:工程)?/, /运维/, /FDE/i, /风控/, /财务/, /运营/, /研发/,
  ]
  for (const re of rolePatterns) {
    const m = re.exec(s)
    if (m) return m[0].replace(/师$/, '').replace(/负责$/, '')
  }
  return ''
}

/** 校验候选姓名是否合法（2~4 个汉字，或 2~14 位英文名）。 */
function cleanCandidateName(raw) {
  let s = String(raw ?? '').trim()
  s = s.replace(/^[，。、,.\s:：]+|[，。、,.\s:：]+$/g, '')
  s = s.replace(/(?:啊|呀|哈|吧|呢|哦)$/, '')
  if (!s) return ''
  // 英文名
  if (/^[A-Za-z][A-Za-z0-9_-]{1,13}$/.test(s)) {
    if (/^(?:ok|hi|hello|yes|no|api|sql|json|http|post|get|put|delete|order|user|status)$/i.test(s)) return ''
    return s
  }
  // 中文姓名/称呼（如 王强、李明、王总、李工、欧阳修）
  if (!/^[\u4e00-\u9fa5]{2,4}$/.test(s)) return ''
  if (STOP_NAMES.has(s)) return ''
  if (/^(?:负责|我是|我叫|这边|大家|各位|产品|后端|前端|研发|架构|测试|运维|业务|财务|风控|技术|工程|经理|总监|部门|团队)$/.test(s)) {
    return ''
  }
  // 排除以常见虚词开头的误提取
  if (/^(?:这个|那个|一个|什么|怎么|不是|没有|可以|需要|主要|就是|应该|觉得|认为|想|说|看|听)/.test(s)) return ''
  return s
}

/** 拼装规范展示名（例如“王强（订单业务）”，若姓名本身已带称呼如“王总”且无额外标签则保持“王总”）。 */
function formatDisplayName(name, titleTag) {
  if (!titleTag) return name
  if (name.includes(titleTag)) return name
  return `${name}（${titleTag}）`
}

/**
 * 从单条会议发言中识别“开场主动自我介绍”。
 *
 * @param {string} text
 * @returns {{
 *   kind: 'self_intro',
 *   name: string,
 *   titleTag: string,
 *   displayName: string,
 *   role: 'business' | 'engineer' | 'fde',
 *   isPureIntro: boolean,
 * } | null}
 */
export function extractSelfIntroduction(text) {
  const s = String(text ?? '').trim()
  if (s.length < 3 || s.length > 140) return null

  let candidate = ''
  let inlineTag = ''

  // 模式 1：显式“我叫 XXX / 叫我 XXX / 鄙人 XXX / 本人 XXX”
  const mCall = /(?:我叫|叫我|大家可以叫我|本人叫?)\s*([A-Za-z][A-Za-z0-9_-]{1,13}|[\u4e00-\u9fa5]{2,4})(?=[，。！？、,.\s；;]|负责|来自|是|在|做|$)/.exec(s)
  if (mCall) {
    candidate = cleanCandidateName(mCall[1])
  }

  // 模式 2：“我是 [部门/岗位] 的 XXX”（例如：我是负责风控的刘总 / 我是订单业务的王强 / 我是来自财务部的赵敏）
  if (!candidate) {
    const mDept = /(?:我是|这边是|我这边是)(?:来自|负责|做)?([\u4e00-\u9fa5A-Za-z0-9]{2,8})的\s*([A-Za-z][A-Za-z0-9_-]{1,13}|[\u4e00-\u9fa5]{2,4})(?=[，。！？、,.\s；;]|负责|今天|很高兴|这边|$)/.exec(s)
    if (mDept) {
      const n = cleanCandidateName(mDept[2])
      if (n) {
        candidate = n
        inlineTag = mDept[1].replace(/^(?:来自|负责|做)/, '').trim()
      }
    }
  }

  // 模式 3：“我是 [岗位] XXX”（例如：我是产品经理陈晓 / 我是后端架构李明 / 我是架构师老周）
  if (!candidate) {
    const mTitleName = /(?:我是|这边是)(产品经理|产品总监|产品|后端架构师?|前端架构师?|架构师|后端研发|后端开发|后端|前端研发|前端开发|前端|服务端|研发|测试|运维|风控|财务|运营|项目经理|FDE)\s*([A-Za-z][A-Za-z0-9_-]{1,13}|[\u4e00-\u9fa5]{2,4})(?=[，。！？、,.\s；;]|负责|今天|很高兴|这边|$)/i.exec(s)
    if (mTitleName) {
      const n = cleanCandidateName(mTitleName[2])
      if (n) {
        candidate = n
        inlineTag = mTitleName[1].replace(/师$/, '')
      }
    }
  }

  // 模式 4：“我是 XXX（，负责… / ，后端… / 。”）（例如：大家好，我是王强，负责订单业务 / 哈喽我是王总）
  if (!candidate) {
    const mAm = /(?:^|[，。！？、,.\s])(?:我是|我这边是|这边是)\s*([A-Za-z][A-Za-z0-9_-]{1,13}|[\u4e00-\u9fa5]{2,4})(?=[，。！？、,.\s；;]|负责|做|来自|在|今天|很高兴|$)/.exec(s)
    if (mAm) {
      candidate = cleanCandidateName(mAm[1])
    }
  }

  if (!candidate) return null

  const titleTag = inlineTag || extractTitleTag(s)
  const role = inferSpeakerRole(`${candidate} ${titleTag} ${s}`)
  const displayName = formatDisplayName(candidate, titleTag)
  const isPureIntro = !CONTRACT_INTENT_RE.test(s)

  return {
    kind: 'self_intro',
    name: candidate,
    titleTag,
    displayName,
    role,
    isPureIntro,
  }
}

/**
 * 从主持人发言中提取“点名请某位参会人发言”（例如：“先请财务的赵总介绍一下背景”）。
 *
 * @param {string} text
 * @returns {{
 *   kind: 'nomination',
 *   name: string,
 *   titleTag: string,
 *   displayName: string,
 *   role: 'business' | 'engineer' | 'fde',
 * } | null}
 */
export function extractNomination(text) {
  const s = String(text ?? '').trim()
  if (s.length < 4 || s.length > 120) return null

  let candidate = ''
  let inlineTag = ''

  // 模式 1：请 [部门/岗位] 的 XXX（给大家/跟大家/先/来 讲一下/介绍一下/打个招呼/发言）
  const m1 = /(?:有请|先请|下面再?请|接下来先?请|请|交给|让)(?:一下)?([\u4e00-\u9fa5A-Za-z0-9]{2,8})的\s*([A-Za-z][A-Za-z0-9_-]{1,13}|[\u4e00-\u9fa5]{1,2}(?:总|工|姐|哥|老师|经理|总监)|[\u4e00-\u9fa5]{2,4}?)(?=\s*(?:给大家|给各位|跟大家|向大家|为大家|大家|各位|先|来|给|跟|帮|讲|说|介绍|分享|发言|补充|同步|做个|打个|开始|，|。|$))/.exec(s)
  if (m1) {
    const n = cleanCandidateName(m1[2])
    if (n) {
      candidate = n
      inlineTag = m1[1]
    }
  }

  // 模式 2：请 [岗位] XXX / 请 XXX 介绍一下
  if (!candidate) {
    const m2 = /(?:有请|先请|下面再?请|接下来先?请|请|交给)(?:一下)?(产品经理|产品总监|产品|架构师|后端|前端|研发|测试|运维|风控|财务|运营|FDE)?\s*([A-Za-z][A-Za-z0-9_-]{1,13}|[\u4e00-\u9fa5]{1,2}(?:总|工|姐|哥|老师|经理|总监)|[\u4e00-\u9fa5]{2,4}?)(?=\s*(?:给大家|给各位|跟大家|向大家|为大家|大家|各位|先|来|给|跟|帮|讲|说|介绍|分享|发言|补充|同步|做个|打个|开始|这边|，|。|$))/i.exec(s)
    if (m2) {
      const n = cleanCandidateName(m2[2])
      if (n) {
        candidate = n
        inlineTag = m2[1] || ''
      }
    }
  }

  if (!candidate) return null

  const titleTag = inlineTag || extractTitleTag(s)
  const role = inferSpeakerRole(`${candidate} ${titleTag} ${s}`)
  return {
    kind: 'nomination',
    name: candidate,
    titleTag,
    displayName: formatDisplayName(candidate, titleTag),
    role,
  }
}
