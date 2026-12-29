/**
 * 内置示例遗留 FastAPI 服务与业务评审会演示剧本。
 *
 * 让用户无需提前准备老项目或 API Key，打开作战台即可一键体验：
 * 遗留代码基线抽取 → 模糊需求澄清 → 破坏性变更红牌预警 → 兼容收敛 → 审批生成多语言改造产物。
 *
 * @module koine-fde/demo-fixture
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const DEMO_APP_PY = `"""遗留订单中心 FastAPI 服务（Koine-FDE 示例原系统）。"""

from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI(title="legacy-orders")


class Order(BaseModel):
    id: str
    customer_id: str
    amount: float
    status: str = "pending"


class CreateOrderRequest(BaseModel):
    customer_id: str
    amount: float


@app.get("/orders", response_model=list[Order])
def list_orders(limit: int = 20):
    """查询订单列表。"""
    return []


@app.get("/orders/{order_id}", response_model=Order)
def get_order(order_id: str):
    """按订单号查询详情。"""
    return Order(id=order_id, customer_id="c-1", amount=99.0)


@app.post("/orders", response_model=Order, status_code=201)
def create_order(payload: CreateOrderRequest):
    """创建新订单。"""
    return Order(id="ord-1", customer_id=payload.customer_id, amount=payload.amount)
`

/** 确保示例遗留 FastAPI 项目存在于本地数据目录中。 */
export function ensureDemoLegacyProject(dataDir) {
  const dir = join(dataDir, 'demo-legacy-orders')
  mkdirSync(dir, { recursive: true })
  const appFile = join(dir, 'app.py')
  if (!existsSync(appFile)) {
    writeFileSync(appFile, DEMO_APP_PY, 'utf8')
  }
  return dir
}

/** 一键模拟评审会的 3 幕标准对话流（第 4 步为人工审批生成）。 */
export const DEMO_SCRIPT = [
  {
    speaker: '王总（业务方）',
    role: 'business',
    content: '最近大客户投诉多，我们要在订单上加一个加急优先级字段，方便调度系统识别高优订单。',
  },
  {
    speaker: '王总（业务方）',
    role: 'business',
    content: '顺便为了省存储，直接把 `Order.status` 改成整型 int 状态码吧，老的 pending/paid 字符串太乱了。',
  },
  {
    speaker: '李工（后端架构）',
    role: 'engineer',
    content: '有道理，那就保留 `Order.status` 不变，在 `Order` 上新增可选且可空的 `priority` 字段（string），再新增取消订单接口 `POST /orders/{order_id}/cancel`，并要求必填请求头 `X-Tenant-Id`。',
  },
]
