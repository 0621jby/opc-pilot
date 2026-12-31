export const sampleRepositoryId = "workbench-sample";
export const sampleProjectName = "样例 · 订单优惠助手";

export const sampleTask = {
  title: "为订单金额添加百分比优惠",
  instruction: [
    "为 src/order-total.mjs 的 calculateTotal 添加可选的折扣百分比参数，缺省为 0，保留现有调用行为。",
    "只接受 0 至 100 的有限数字，非法值抛出 RangeError。金额使用整数分，按折扣后的总金额四舍五入。",
    "保留原有测试，在 test/order-total.test.mjs 分别新增三个测试用例，覆盖 15% 优惠、按分取整和非法折扣。只修改这两个文件。",
  ].join("\n"),
};
