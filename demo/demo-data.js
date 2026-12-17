/* ===========================================================
   演示数据 · 全部为示例 / 虚构，非真实学生数据、非生产课堂数据
   用途：课堂现场演示 A1 名单导入健壮性、A4 答题统计增强、
         A5 课堂过程数据入仓时，作为本地 mock 的输入。
   说明：不向任何云端生产环境写入或删除数据（考题 1.2 第 3 条 / W-03）。
   =========================================================== */
(function(){
  "use strict";

  var ROOM = "ISAD-DEMO-01";   /* 虚构课堂号，非生产课堂号 */

  /* A1 演示名单：10 行，故意含 2 个重复学号、2 个非法学号、1 个空专业。
     预期：成功 6 行 / 跳过 4 行，与 D5 T02-4 验收点口径一致。
     学号为 99000000XX 形态的虚构值，不涉及任何真实学号。 */
  var ROSTER_TEXT = [
    "序号,学号,姓名,专业",
    "1,9900000001,张三（示例）,信息资源管理",
    "2,9900000002,李四（示例）,图书馆学",
    "3,9900000001,王五（示例）,档案学",
    "4,ABC123,赵六（示例）,信息资源管理",
    "5,9900000003,钱七（示例）,",
    "6,9900000004,孙八（示例）,图书馆学",
    "7,9900000005,周九（示例）,档案学",
    "8,9900000006,吴十（示例）,信息资源管理",
    "9,12345,郑十一（示例）,档案学",
    "10,9900000004,冯十二（示例）,图书馆学"
  ].join("\n");

  /* 题目：answer_index 仅存在于本地 mock 数据库，学生端 select 列清单不含该列。
     options 以 JSON 字符串存储，与 parseOptions() 期望一致。 */
  function opts(a){ return JSON.stringify(a); }
  var QUESTIONS = [
    {
      id: 1, room: ROOM,
      stem: "（示例）以下哪一项属于信息系统规划阶段的主要产出？",
      options: opts(["可行性分析报告", "需求规格说明书", "ER 图", "测试用例"]),
      published: true, answer_index: 1,
      created_at: "2026-12-17T02:00:00.000Z", updated_at: "2026-12-17T02:00:00.000Z"
    },
    {
      id: 2, room: ROOM,
      stem: "（示例）需求追踪矩阵（RTM）的核心作用是什么？",
      options: opts(["存储代码", "追踪需求到设计与测试", "美化界面", "压缩图片"]),
      published: true, answer_index: 0,
      created_at: "2026-12-17T02:01:00.000Z", updated_at: "2026-12-17T02:01:00.000Z"
    }
  ];

  var DANMAKU = [
    {id: 101, room: ROOM, content: "（示例）老师，这道题的选项能再解释一下吗", nickname: "同学A（示例）", visible: true, created_at: "2026-12-17T02:02:00.000Z"},
    {id: 102, room: ROOM, content: "（示例）听懂了，谢谢", nickname: "同学B（示例）", visible: true, created_at: "2026-12-17T02:02:12.000Z"},
    {id: 103, room: ROOM, content: "（示例）数据入仓的字段口径在哪里看", nickname: "同学C（示例）", visible: true, created_at: "2026-12-17T02:02:31.000Z"},
    {id: 104, room: ROOM, content: "（示例）已提交答卷", nickname: "同学A（示例）", visible: true, created_at: "2026-12-17T02:03:05.000Z"}
  ];

  /* 20 条有效答卷 + 1 条无效（choice=4，被 computeStats 过滤）。
     题目 1 的答案键为 1（B），其中 8 条选 1 → 正确率 40.0%，
     与 D5 T03-2 验收点一致。display_name 为虚构昵称。 */
  var CHOICES = [1,1,1,1,1,1,1,1,0,0,0,2,2,2,3,3,3,0,2,3,4];
  var ANSWERS = CHOICES.map(function(c, i){
    return {
      id: 201 + i, room: ROOM, question_id: 1,
      display_name: "同学" + String.fromCharCode(65 + (i % 8)) + "（示例）",
      choice: c, created_at: "2026-12-17T02:0" + (4 + (i % 5)) + ":00.000Z",
      idempotency_key: "cf-" + ROOM + "-q1-demo" + ("000" + i).slice(-3)
    };
  });

  window.DEMO_DATA = {
    room: ROOM,
    rosterText: ROSTER_TEXT,
    questions: QUESTIONS,
    danmaku: DANMAKU,
    answers: ANSWERS,
    sample: true,
    note: "全部为示例 / 虚构数据；非真实名单、学号或生产课堂数据"
  };
})();
