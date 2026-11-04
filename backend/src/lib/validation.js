const dateFields = new Set(['date_from','date_to','start_date','end_date','period_start','period_end','valid_from','valid_to','join_date','on']);
const booleans = new Set(['active','is_active','manual_edit','must_change_password','requires_allocation','requires_approval','is_paid','force']);
const numbers = new Set(['wage','amount','duration','sequence','day_of_week','break_minutes']);
const strings = new Set(['name','code','email','password','currentPassword','newPassword','state','status','employee_type','type','unit','category','compute_type','formula','percent_base','color','phone','bank_account','work_email','notes','note','reason','timezone']);

export function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && value >= '1900-01-01' && value <= '2100-12-31'
    && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}

/** Reject malformed input before handlers do date arithmetic or string operations. */
export function validateInputs(req, res, next) {
  for (const source of [req.query, req.body]) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) return res.status(400).json({error:'Expected an object'});
    for (const [key,value] of Object.entries(source)) {
      if(source===req.query && typeof value!=='string') return res.status(400).json({error:`${key} must be a single value`});
      if (value === undefined || value === '') continue;
      let error;
      if (dateFields.has(key) && value !== null && !validDate(value)) error='must be a valid date (YYYY-MM-DD, 1900–2100)';
      if ((key.endsWith('_id') || key==='exclude_id') && value !== null && (!/^\d+$/.test(String(value)) || Number(value)<1 || Number(value)>2147483647)) error='must be a positive integer';
      if (source===req.body && booleans.has(key) && typeof value!=='boolean') error='must be true or false';
      if (source===req.body && numbers.has(key) && (value===null || typeof value==='boolean' || !Number.isFinite(Number(value)))) error='must be a finite number';
      if (source===req.body && strings.has(key) && value!==null && (typeof value!=='string' || value.length>4000)) error='must be text (up to 4000 characters)';
      if (['name','code','email','state','status','type','unit'].includes(key) && value===null) error='cannot be empty';
      if (key==='employee_ids' && (!Array.isArray(value) || value.length>500 || !value.every((v)=>Number.isInteger(v)&&v>0))) error='must contain up to 500 employee IDs';
      if (key==='color' && (typeof value!=='string' || !/^#[\da-f]{6}$/i.test(value))) error='must be a six-digit hex color';
      if (error) return res.status(400).json({error:`${key} ${error}`});
    }
  }
  for (const [from,to] of [['period_start','period_end'],['date_from','date_to']]) {
    const source = req.method==='GET' ? req.query : req.body;
    if (source[from] && source[to] && (source[to]<source[from] || (Date.parse(source[to])-Date.parse(source[from]))/86400000>366)) {
      return res.status(400).json({error:'Date ranges must run forwards and cover at most 366 days'});
    }
  }
  next();
}
