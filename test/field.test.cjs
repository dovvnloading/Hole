const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root,file),'utf8');
const field = vm.runInNewContext(read('field.js') + '\nField');
const {data,escape} = field.trace();
const {critical,width,height,range} = field;
const sample = b => Math.round((Math.cbrt(b-critical)+Math.cbrt(critical))*(width-1)/range);

test('the orbit atlas is finite and starts at the observer', () => {
  assert.equal(data.length,width*height);
  assert.ok(data.every(Number.isFinite));
  assert.ok(escape.every(Number.isFinite));
  for (let i=0;i<width;i++) assert.ok(Math.abs(data[i]-1/field.R)<1e-7);
});

test('subcritical rays are captured and escaping rays bend more near the shadow', () => {
  for (const b of [0.1,1,2.5,2.59]) {
    assert.equal(escape[sample(b)],0);
    assert.equal(data[(height-1)*width+sample(b)],1);
  }
  const angles = [2.65,3,4,6,10,20].map(b => escape[sample(b)]);
  assert.ok(angles[0]>2*Math.PI);
  assert.ok(angles.every((a,i) => a>0 && (!i || a<angles[i-1])));
});

test('the turning point satisfies the null geodesic first integral', () => {
  for (const b of [2.75,3.25,6,14]) {
    const i = sample(b);
    const actual = critical+(range*i/(width-1)-Math.cbrt(critical))**3;
    let u=0;
    for (let j=0;j<height;j++) u=Math.max(u,data[j*width+i]);
    assert.ok(Math.abs((1-u)*u*u*actual*actual - 1)<.0001);
  }
});

test('the page is self-contained under a project subpath', () => {
  const html = read('index.html');
  const paths = [...html.matchAll(/(?:src|href)="([^"#][^"]*)"/g)].map(m => m[1]);
  assert.ok(paths.includes('main.js'));
  for (const file of paths) {
    assert.ok(!file.startsWith('/') && !file.includes('://') && !file.includes('..'));
    assert.ok(fs.statSync(path.join(root,file)).isFile());
    if (file.endsWith('.js')) new vm.Script(read(file),{filename:file});
  }
  for (const [,id] of html.matchAll(/<use href="#([^"]+)"/g)) assert.ok(html.includes('id="'+id+'"'));
});
