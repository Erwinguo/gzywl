import io
import sqlite3
import zipfile
from contextlib import closing
from xml.sax.saxutils import escape

HEADERS = ['线索编号', '手机号码', '来源渠道', '首次授权时间', '最近授权时间', '跟进状态', '备注', '授权文案']
KEYS = ['id', 'phone', 'source', 'created', 'last_seen', 'status', 'note', 'consent']


def xlsx(rows):
    data = [HEADERS] + [[str(row[k]) for k in KEYS] for row in rows]
    body = []
    for index, row in enumerate(data, 1):
        cells = ''.join(f'<c r="{chr(65+j)}{index}" t="inlineStr"><is><t xml:space="preserve">{escape(v)}</t></is></c>' for j, v in enumerate(row))
        body.append(f'<row r="{index}">{cells}</row>')
    output = io.BytesIO()
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')
        z.writestr('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        z.writestr('xl/workbook.xml', '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="客户线索" sheetId="1" r:id="rId1"/></sheets></workbook>')
        z.writestr('xl/_rels/workbook.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
        z.writestr('xl/worksheets/sheet1.xml', '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="8" width="26" customWidth="1"/></cols><sheetData>' + ''.join(body) + '</sheetData><autoFilter ref="A1:H' + str(len(data)) + '"/></worksheet>')
    return output.getvalue()


def database(rows):
    # A fresh database contains only the selected tenant's leads, never accounts or sessions.
    import tempfile
    from pathlib import Path
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / 'export.sqlite3'
        with closing(sqlite3.connect(path)) as db:
            with db:
                db.execute('CREATE TABLE leads(' + ','.join(k + ' TEXT' for k in KEYS) + ')')
                db.executemany('INSERT INTO leads VALUES(?,?,?,?,?,?,?,?)', [[row[k] for k in KEYS] for row in rows])
        return path.read_bytes()
