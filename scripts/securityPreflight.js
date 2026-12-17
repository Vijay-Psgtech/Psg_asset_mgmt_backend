require('dotenv').config();
const { getSecurityReadiness } = require('../utils/securityReadiness');

const report = getSecurityReadiness();
console.log(JSON.stringify(report, null, 2));
if (report.productionIssues.length) process.exitCode = 1;
