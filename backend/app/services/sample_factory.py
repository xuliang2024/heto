from io import BytesIO

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt


def _set_table_borderless(table) -> None:
    tbl_pr = table._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), "none")
        borders.append(el)
    tbl_pr.append(borders)


def build_sample_contract_docx(
    title: str = "液晶拼接屏销售合同",
    contract_no: str = "HT-DEMO-20260001",
    party_a: str = "明远数科信息技术有限公司",
    party_b: str = "星云智联科技有限公司",
) -> bytes:
    """使用 python-docx 构造一份结构完整的 3 页《液晶拼接屏销售合同》真实 .docx 文档。"""
    doc = Document()

    p_title = doc.add_paragraph()
    p_title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p_title.add_run(title)
    r.bold = True
    r.font.size = Pt(20)

    p_no = doc.add_paragraph()
    p_no.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    r_no = p_no.add_run(f"合同号：{contract_no}")
    r_no.bold = True

    for line in (
        f"甲方：{party_a}",
        "联系人：陈明远 13800138002",
        "地址：示例市数字经济创新区明远路 168 号",
        f"乙方：{party_b}",
        "联系人：林致远 13800138001",
        "地址：示例市高新技术产业园区星云大道 88 号",
    ):
        doc.add_paragraph(line)

    h1 = doc.add_paragraph()
    h1.add_run("一、产品名称、规格、数量、单价及金额").bold = True

    headers = ["品名", "规格", "计量单位", "数量", "单价（元/台）", "金额（元）"]
    rows_data = [
        ["65寸液晶拼接屏（防爆）", "P-XH650", "台", "6", "3900", "23400"],
        ["前维护支架", "JMX-BG-128", "套", "6", "220", "1320"],
        ["设备处理器", "一台电脑开八窗", "套", "1", "5500", "5500"],
        ["配套线材", "HDMI高清线+网线", "批", "1", "500", "500"],
        ["辅材配件", "JMX-PHM", "套", "6", "/", "免费赠送"],
        ["包装运输费", "/", "批", "1", "900", "900"],
        ["技术服务费", "/", "次", "1", "1800", "1800"],
    ]
    tbl = doc.add_table(rows=len(rows_data) + 2, cols=6)
    for idx, h in enumerate(headers):
        tbl.rows[0].cells[idx].text = h
    for r_idx, r_data in enumerate(rows_data, start=1):
        for c_idx, val in enumerate(r_data):
            tbl.rows[r_idx].cells[c_idx].text = val
    # 合计行合并前 5 列
    total_row = tbl.rows[-1]
    merged = total_row.cells[0].merge(total_row.cells[4])
    merged.text = "总合计：（含增值税专票）"
    total_row.cells[5].text = "¥33420"

    p_cur = doc.add_paragraph("币别：人民币")
    p_cur.alignment = WD_ALIGN_PARAGRAPH.RIGHT

    for heading, body in (
        ("二、收件人及收货地址：", "甲方指定项目现场收货，具体收件信息发货前以书面确认为准。"),
        ("三、交货周期：", "款到7个工作日内安排发货，会根据项目进度按甲方需求依次发货。"),
        (
            "四、运输、包装方式及费用：",
            "纸箱加珍珠棉（泡沫棉）。乙方包邮到货，货物到达交货地点，当场验收外观有无破损，如发现屏破损，要做异常签收，并当着物流送货人员的面拍照，第一时间通知乙方。",
        ),
        (
            "五、质量要求及验收标准：",
            "双方协商约定按供货方提供的技术方案执行。按需方要求我公司对产品免费保修壹年（除人为损坏除外）。超出保修期，乙方收取维修配件成本。如需乙方提供上门服务，乙方技术人员的差旅费用由甲方承担。",
        ),
    ):
        ph = doc.add_paragraph()
        ph.add_run(heading).bold = True
        doc.add_paragraph(body)

    # 第 2 页：结算方式与双方责任
    doc.add_page_break()
    p6 = doc.add_paragraph()
    p6.add_run("六、结算方式：").bold = True
    for line in (
        "公司转账",
        f"收款人名称：{party_b}",
        "收款开户行：示例银行股份有限公司高新科技支行",
        "账号：6222020000000001001",
        "结算期限：合同总金额：¥33420元（大写人民币：叁万叁仟肆佰贰拾元整），合同签订后支付货款50%即 ¥16710元，项目安装调试完毕后，甲方一次性付清剩余50%货款即 ¥16710元。付款后两个工作日内配货发货，并依法开具增值税专票。",
    ):
        doc.add_paragraph(line)

    p7 = doc.add_paragraph()
    p7.add_run("七、双方责任：").bold = True
    p7a = doc.add_paragraph()
    p7a.add_run("（一）乙方责任：").bold = True
    for line in (
        "1、乙方不得以任何理由（甲方拖延付款时间除外）拖延或者拒绝供货，由此产生的一切后果均由乙方承担，并且甲方有权终止合同。",
        "2、乙方按供货清单供货，出现不符合清单数量及规格要求的，由乙方负责调换和补偿。",
        "3、乙方所供货物必须全部达到国家规定标准，若乙方所供货物发生质量事故，由此给甲方造成的全部经济损失由乙方承担。",
        "4、乙方所提供的货物无条件接受甲方的监督检查。",
    ):
        doc.add_paragraph(line)

    p7b = doc.add_paragraph()
    p7b.add_run("（二）甲方责任：").bold = True
    for line in (
        "1、甲方应按时支付相应货款，同时，任何生产通知、工艺更改等必须以书面形式并取得乙方的确认回复后方视为有效的执行文件；因变更而产生的任何延期，由甲方负责。",
        "2、按照合同规定及时支付款项，款未付清，产品所有权归乙方。",
        "3、甲方准时支付款项后，乙方必须确保交货期，如未能按时交货，甲方保留追讨损失的权利。",
    ):
        doc.add_paragraph(line)

    p8 = doc.add_paragraph()
    p8.add_run("八、违约责任与争议解决：").bold = True
    for line in (
        "1、本合同适用《中华人民共和国民法典》。甲乙双方应本着友好协商的方式解决问题，协商不成提交当地人民法院诉讼解决。",
        "2、任何一方如确因不可抗力因素导致不能履行合同的，应及时通知对方并免于承担违约责任。",
        "3、本合同生效后，任何一方不履行合同约定义务的，日迟延违约金为千分之五。",
        "4、本合同一式贰份，甲方壹份，乙方壹份，传真件或电子签章件与原件具有同等法律效力。",
    ):
        doc.add_paragraph(line)

    # 第 3 页：甲乙方签字盖章栏
    doc.add_page_break()
    doc.add_paragraph("（以下无正文，为本合同签字盖章页）")
    sign_tbl = doc.add_table(rows=1, cols=2)
    _set_table_borderless(sign_tbl)

    left_cell = sign_tbl.rows[0].cells[0]
    left_cell.text = (
        f"甲方：{party_a}\n"
        "地址：示例市数字经济创新区明远路 168 号\n\n"
        "法定代表人：（公司盖章）\n"
        "日期：      年      月      日"
    )

    right_cell = sign_tbl.rows[0].cells[1]
    right_cell.text = (
        f"乙方：{party_b}\n"
        "地址：示例市高新技术产业园区星云大道 88 号\n\n"
        "法定代表人：（公司盖章）\n"
        "日期：2026年12月14日"
    )

    buf = BytesIO()
    doc.save(buf)
    return buf.getvalue()
