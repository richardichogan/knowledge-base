import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import JSZip from 'jszip';
import { parseDrawio } from '../src/services/drawioImport.js';
import { parseVisio } from '../src/services/visioImport.js';
import { diagramFileFormat } from '../src/services/diagramFileText.js';
import type { DiagramDocument, DiagramNode } from '../src/types/diagram.js';

const named = (document: DiagramDocument, label: string): DiagramNode => {
  const found = document.nodes.find(n => n.label === label);
  assert.ok(found, `expected a shape labelled ${label}`);
  return found;
};

const drawioModel = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="lane" value="Customer" style="swimlane;horizontal=0;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1"><mxGeometry x="100" y="100" width="600" height="200" as="geometry"/></mxCell>
<mxCell id="a" value="&lt;b&gt;Start&lt;/b&gt;&lt;br&gt;here&amp;nbsp;now" style="rounded=1;arcSize=50;html=1;fillColor=#d5e8d4;" vertex="1" parent="lane"><mxGeometry x="60" y="60" width="120" height="60" as="geometry"/></mxCell>
<mxCell id="g" style="group" vertex="1" parent="1"><mxGeometry x="400" y="400" width="300" height="100" as="geometry"/></mxCell>
<UserObject label="Check" tooltip="Is it valid?" owner="Ops" id="b"><mxCell style="rhombus;whiteSpace=wrap;fontStyle=1;" vertex="1" parent="g"><mxGeometry x="10" y="10" width="80" height="80" as="geometry"/></mxCell></UserObject>
<mxCell id="c" value="" style="shape=mxgraph.azure.function_apps;" vertex="1" parent="1"><mxGeometry x="800" y="400" width="50" height="50" as="geometry"/></mxCell>
<mxCell id="e1" value="" style="edgeStyle=orthogonalEdgeStyle;exitX=1;exitY=0.5;endArrow=block;dashed=1;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"><Array as="points"><mxPoint x="300" y="190"/></Array></mxGeometry></mxCell>
<mxCell id="lbl" value="yes" style="edgeLabel;" vertex="1" connectable="0" parent="e1"><mxGeometry x="-0.2" relative="1" as="geometry"/></mxCell>
<mxCell id="e2" value="loose" style="endArrow=classic;" edge="1" parent="1" source="c"><mxGeometry relative="1" as="geometry"><mxPoint x="900" y="600" as="targetPoint"/></mxGeometry></mxCell>
</root></mxGraphModel>`;

test('draw.io import keeps lanes, labels, metadata and connectors across plain and compressed pages', () => {
  const packed = deflateRawSync(Buffer.from(encodeURIComponent(drawioModel), 'latin1')).toString('base64');
  const pages = parseDrawio(`<mxfile><diagram name="Plain">${drawioModel}</diagram><diagram name="Packed">${packed}</diagram></mxfile>`);
  assert.deepEqual(pages.map(p => p.name), ['Plain', 'Packed']);
  assert.deepEqual(pages[1]!.document.nodes.map(n => [n.kind, n.label]), pages[0]!.document.nodes.map(n => [n.kind, n.label]));

  const document = pages[0]!.document;
  const lane = named(document, 'Customer');
  assert.equal(lane.kind, 'swimlane');
  assert.deepEqual([lane.x, lane.y], [80, 80], 'content is moved to the canvas origin');
  const start = named(document, '**Start**\nhere now');
  assert.equal(start.kind, 'terminator');
  assert.equal(start.parentId, lane.id);
  const check = named(document, '**Check**');
  assert.equal(check.kind, 'decision');
  assert.equal(check.parentId, null, 'draw.io groups are dissolved');
  assert.match(check.description ?? '', /Is it valid\?[\s\S]*owner: Ops/);
  assert.equal(named(document, 'Function apps').kind, 'process');
  assert.equal(named(document, 'loose').kind, 'line');

  assert.equal(document.edges.length, 1);
  const edge = document.edges[0]!;
  assert.deepEqual([edge.sourceId, edge.targetId], [start.id, check.id]);
  assert.deepEqual([edge.sourcePort, edge.route, edge.label, edge.dashed, edge.arrows], ['right', 'orthogonal', 'yes', true, 'end']);
  assert.deepEqual(edge.waypoints, [{ x: 280, y: 170 }]);
  assert.ok(pages[0]!.notes.some(n => n.includes('stencil')));
});

test('Visio import inherits master geometry and text, and turns Connects into connectors', async () => {
  const zip = new JSZip();
  const ns = 'xmlns="http://schemas.microsoft.com/office/visio/2012/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const rels = (target: string): string => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="${target}"/></Relationships>`;
  zip.file('visio/pages/pages.xml', `<Pages ${ns}><Page ID="0" NameU="Overview"><PageSheet><Cell N="PageHeight" V="8.5"/></PageSheet><Rel r:id="rId1"/></Page></Pages>`);
  zip.file('visio/pages/_rels/pages.xml.rels', rels('page1.xml'));
  zip.file('visio/masters/masters.xml', `<Masters ${ns}><Master ID="5" NameU="Terminator"><Rel r:id="rId1"/></Master></Masters>`);
  zip.file('visio/masters/_rels/masters.xml.rels', rels('master1.xml'));
  zip.file('visio/masters/master1.xml', `<MasterContents ${ns}><Shapes><Shape ID="5"><Cell N="Width" V="1.5"/><Cell N="Height" V="0.75"/><Cell N="FillForegnd" V="#d5e8d4"/><Text>Start</Text></Shape></Shapes></MasterContents>`);
  zip.file('visio/pages/page1.xml', `<PageContents ${ns}><Shapes>
<Shape ID="1" NameU="Process" Type="Shape"><Cell N="PinX" V="2"/><Cell N="PinY" V="7"/><Cell N="Width" V="1"/><Cell N="Height" V="0.5"/><Cell N="FillForegnd" V="#dae8fc"/><Section N="Character"><Row IX="0"><Cell N="Style" V="1"/><Cell N="Size" V="0.125"/></Row></Section><Text><cp IX="0"/>Hello</Text></Shape>
<Shape ID="2" NameU="Decision" Type="Shape"><Cell N="PinX" V="4"/><Cell N="PinY" V="7"/><Cell N="Width" V="1"/><Cell N="Height" V="1"/><Text>OK?</Text></Shape>
<Shape ID="4" Master="5" Type="Shape"><Cell N="PinX" V="2"/><Cell N="PinY" V="5"/></Shape>
<Shape ID="3" NameU="Dynamic connector" Type="Shape"><Cell N="BeginX" V="2.5"/><Cell N="BeginY" V="7"/><Cell N="EndX" V="3.5"/><Cell N="EndY" V="7"/><Cell N="EndArrow" V="13"/><Text>next</Text></Shape>
</Shapes><Connects><Connect FromSheet="3" FromCell="BeginX" ToSheet="1"/><Connect FromSheet="3" FromCell="EndX" ToSheet="2"/></Connects></PageContents>`);
  const bytes = await zip.generateAsync({ type: 'nodebuffer' });
  assert.equal(diagramFileFormat(bytes, 'flow.vsdx'), 'visio');

  const [page] = await parseVisio(bytes);
  assert.ok(page);
  assert.equal(page.name, 'Overview');
  const document = page.document;
  const hello = named(document, '**Hello**');
  assert.deepEqual([hello.kind, hello.width, hello.height, hello.fill, hello.fontSize], ['process', 96, 48, '#dae8fc', 12]);
  const decision = named(document, 'OK?');
  assert.equal(decision.kind, 'decision');
  const start = named(document, 'Start');
  assert.deepEqual([start.kind, start.width, start.height, start.fill], ['terminator', 144, 72, '#d5e8d4']);
  assert.ok(start.y > hello.y, 'Visio y is flipped so lower pins sit lower on the canvas');

  assert.equal(document.edges.length, 1);
  const edge = document.edges[0]!;
  assert.deepEqual([edge.sourceId, edge.targetId, edge.sourcePort, edge.targetPort, edge.label, edge.arrows], [hello.id, decision.id, 'right', 'left', 'next', 'end']);
});
