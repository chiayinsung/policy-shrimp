/* 政策虾 V6.3 —— 金融业务专业词库（人工梳理，非AI，可溯源）
   设计要点：
   1) 14 类核心业务概念，每类区分「完整业务词 / 政策原文表述 / 俗称」；
   2) 用 family（概念族）+ exclude（概念隔离）明确概念关系：
      —— 账单分期 / 现金分期 / 消费分期 同属 installment 族但彼此隔离，
         避免只因都含“分期”就互相认定为高度相关；
      —— 预借现金 / 信用卡取现 同族且互为同义，可互相扩展；
   3) 供检索做「完整业务词优先 + 概念隔离降权」，不做语义理解。
*/
(function () {
  'use strict';
  window.BIZ_LEXICON = {
    version: '1.0',
    concepts: [
      { id: 'bill_installment', name: '账单分期', family: 'installment',
        full: ['账单分期', '账单分期付款', '信用卡账单分期'],
        original: ['账单分期付款业务', '分期还款', '分期手续费', '应还款项分期'],
        colloquial: ['账单分期', '分期还账单'],
        exclude: ['现金分期', '消费分期'] },
      { id: 'cash_installment', name: '现金分期', family: 'installment',
        full: ['现金分期', '信用卡现金分期', '现金分期业务'],
        original: ['现金分期业务', '专项分期', '信用卡现金分期付款', '资金用途', '信用卡分期资金', '分期资金'],
        colloquial: ['现金分期', '现金额度分期'],
        exclude: ['账单分期', '消费分期'] },
      { id: 'consume_installment', name: '消费分期', family: 'installment',
        full: ['消费分期', '消费分期付款'],
        original: ['消费分期业务', '分期付款', '专项分期额度'],
        colloquial: ['消费分期'],
        exclude: ['账单分期', '现金分期'] },
      { id: 'cash_advance', name: '预借现金', family: 'cash_advance',
        full: ['预借现金', '信用卡预借现金'],
        original: ['预借现金业务', '透支取现', '现金提取', '取现额度', '取现手续费'],
        colloquial: ['预借现金', '信用卡借钱'],
        exclude: [] },
      { id: 'card_withdraw', name: '信用卡取现', family: 'cash_advance',
        full: ['信用卡取现', '信用卡透支取现'],
        original: ['取现', '透支取现', '预借现金', '取现额度', 'ATM取现'],
        colloquial: ['信用卡取现', '卡取现'],
        exclude: [] },
      { id: 'personal_consumer_loan', name: '个人消费贷款', family: 'loan',
        full: ['个人消费贷款', '个人消费信用贷款'],
        original: ['消费贷款', '个人消费贷款', '消费信贷', '受托支付', '贷款用途'],
        colloquial: ['消费贷'],
        exclude: ['个人住房贷款', '经营性贷款'] },
      { id: 'fiscal_subsidy', name: '财政贴息', family: 'subsidy',
        full: ['财政贴息', '个人消费贷款财政贴息'],
        original: ['财政贴息政策', '贴息资金', '贴息比例', '贴息范围', '财政部门贴息'],
        colloquial: ['贴息', '利息补贴'],
        exclude: [] },
      { id: 'early_repayment', name: '提前还款', family: 'repayment',
        full: ['提前还款', '提前还贷'],
        original: ['提前清偿', '提前偿还贷款', '提前结清', '提前还款违约金'],
        colloquial: ['提前还贷', '提前结清'],
        exclude: [] },
      { id: 'penalty', name: '违约金', family: 'penalty',
        full: ['违约金'],
        original: ['违约金', '逾期违约金', '违约赔偿', '罚息'],
        colloquial: ['违约金', '罚金'],
        exclude: [] },
      { id: 'finance_cost', name: '综合融资成本', family: 'cost',
        full: ['综合融资成本', '明示综合融资成本'],
        original: ['综合融资成本', '融资成本', '息费', '收费项目', '年化利率', '成本明示'],
        colloquial: ['融资成本', '真实利率'],
        exclude: [] },
      { id: 'annual_rate', name: '年化利率', family: 'cost',
        full: ['年化利率'],
        original: ['年化利率', '贷款年化利率', '利率定价', '利率上限', '折算年化'],
        colloquial: ['年化', '实际年利率'],
        exclude: [] },
      { id: 'fund_usage', name: '资金用途', family: 'purpose',
        full: ['资金用途', '贷款用途'],
        original: ['资金用途', '资金实际用途', '信用卡资金', '分期资金', '贷款用途', '受托支付', '不得用于', '严禁流入', '用途监控'],
        colloquial: ['用途管理'],
        exclude: [] },
      { id: 'consumer_protection', name: '金融消费者保护', family: 'consumer',
        full: ['金融消费者保护', '消费者权益保护'],
        original: ['金融消费者权益保护', '消费者权益保护', '消费者合法权益', '个人信息保护'],
        colloquial: ['消保', '消费者保护'],
        exclude: [] },
      { id: 'marketing', name: '营销宣传', family: 'marketing',
        full: ['营销宣传', '金融营销宣传'],
        original: ['营销宣传', '金融营销', '宣传推介', '营销活动', '广告宣传', '不当宣传'],
        colloquial: ['营销', '宣传'],
        exclude: [] }
    ],
    /* 概念族：同义可互相扩展 */
    familySynonyms: {
      cash_advance: ['预借现金', '取现', '透支取现', '现金提取'],
      cost: ['综合融资成本', '年化利率', '息费', '收费项目', '明示'],
      subsidy: ['财政贴息', '贴息', '贴息比例'],
      installment: ['分期', '分期付款', '分期手续费']
    }
  };
})();
