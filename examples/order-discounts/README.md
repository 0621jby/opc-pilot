# 订单优惠助手

这个小项目计算订单金额，所有价格都以分为单位。`calculateTotal(items)` 接收包含 `unitPriceCents` 和 `quantity` 的商品列表，返回整数金额。

在项目目录运行 `node --test test/order-total.test.mjs`。样例开发任务会为金额计算增加可选的百分比优惠，并补上对应的边界测试。
