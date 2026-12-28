const fs = require('fs');
const html = fs.readFileSync('app/index.html', 'utf8');
const start = html.indexOf('// --- parsePaymentText 시작 ---');
const end = html.indexOf('// --- parsePaymentText 끝 ---');
if (start < 0 || end < 0) { console.error('markers not found'); process.exit(1); }
const source = html.slice(start, end) + '\nmodule.exports = parsePaymentText;\n';
global.window = {};
const parsePaymentText = new Function(source + '\nreturn parsePaymentText;')();

function parseCSV(text) {
  const rows = []; let row = []; let field = ''; let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rowsconst fs = require('fs');
const html = fs.readFileSync('app/index.html', 'utf8');
const st==const html = fs.readFile.pconst start = html.indexOf('// --- parsePaymentText ?jconst end = html.indexOf('// --- parsePaymentText 끝 ---');
if erif (start < 0 || end < 0) { console.error('markers not founFiconst source = html.slice(start, end) + '\nmodule.exports = parsePaymentText;\n';;
global.window = {};
const parsePaymentText = new Function(source + '\nreturn parrnconst parsePaymentrm
function parseCSV(text) {
  const rows = []; let row = []; let field = ''; le =>  const rows = []; let r v  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    ''    const c = text[i];
    if (inQuotes)      if (inQuotes) {
 ??      if (c === '"me        if (text[i +  n      } else field += c;
    } else if (c === '"') inQuotes = true;
    else rm    } else if (c === '":     else if (c === ',') { row.push(field)DS    else if (c === '\n') { row.push(field); rowsconst ft_const html = fs.readFileSync('app/index.html', 'utf8');
const st==const = const st==const html = fs.readFile.pconst start = html);if erif (start < 0 || end < 0) { console.error('markers not founFiconst source = html.slice(start, end) + '\nmodule.exports = parsePaymentText;\n';;
gl {global.window = {};
const parsePaymentText = new Function(source + '\nreturn parrnconst parsePaymentrm
function parseCSV(text) {
  const rows = [];otconst parsePaymentnufunction parseCSV(text) {
  const rows = []; let row = []; let field = ''; le => (S  const rows = []; let r')    const c = text[i];
    ''    const c = text[i];
    if (inQuotes)      if (inQuotes) {
 ??      if (c === '"me            ''    const c = tld    if (inQuotes)      if (ba ??      if (c === '"me        if (te f    } else if (c === '"') inQuotes = true;
    else rm    } else if (ro    else rm    } else if (c === '":     e})const st==const = const st==const html = fs.readFile.pconst start = html);if erif (start < 0 || end < 0) { console.error('markers not founFiconst source = html.slice(start, end) + '\nmodule.+ gl {global.window = {};
const parsePaymentText = new Function(source + '\nreturn parrnconst parsePaymentrm
function parseCSV(text) {
  const rows = [];otconst parsePaymentnufunction parseCSV(text) {
  const rows = []; let, const parsePaymentTextmpfunction parseCSV(text) {
  const rows = [];otconst parsePaymentnufunction parseCil  const rows = [];otconsd.  const rows = []; let row = []; let field = ''; le => (S  const w    ''    const c = techo ok; ls -la app/index.html work/_parser_check.js 2>&1C-c
