import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query, tx } from '../db.js';
import { permissionsForUser } from '../auth.js';
import { DEMO_PROFILES, demoLoginEnabled, availableDemoProfiles, isReadOnlyDemo } from '../lib/demo.js';
import { ah } from '../lib/crud.js';
import { signAccessToken, generateRefreshToken, hashToken, setRefreshTokenCookie,
  clearRefreshTokenCookie, REFRESH_COOKIE_NAME } from '../lib/tokens.js';

export const authRouter = Router();
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'),10);
const safeUser = ({password_hash, ...user}) => user;
export const loginLimiter = rateLimit({windowMs:15*60*1000,max:10,skipSuccessfulRequests:true,
  standardHeaders:true,legacyHeaders:false,
  handler:(_req,res)=>res.status(429).json({error:'Too many attempts. Try again shortly.'})});
export const loginSchema = z.object({email:z.string().trim().email(),password:z.string().min(1).max(72).refine(v=>Buffer.byteLength(v,'utf8')<=72,'Password must be at most 72 bytes')});
export const changePasswordSchema = z.object({currentPassword:z.string().min(1).max(72).refine(v=>Buffer.byteLength(v,'utf8')<=72,'Password must be at most 72 bytes'),
  newPassword:z.string().min(10,'New password must be at least 10 characters').max(72).refine(v=>Buffer.byteLength(v,'utf8')<=72,'Password must be at most 72 bytes')})
  .refine(d=>d.currentPassword!==d.newPassword,{message:'New password cannot be the same as current password',path:['newPassword']});

async function newSession(c,user,agent) {
  const raw=generateRefreshToken();
  const {rows:[session]}=await c.query(`INSERT INTO refresh_tokens(user_id,token_hash,expires_at,user_agent)
    VALUES ($1,$2,now()+interval '7 days',$3) RETURNING id`,[user.id,hashToken(raw),agent||null]);
  return {raw,accessToken:signAccessToken(user,session.id)};
}

authRouter.get('/demo',ah(async(_req,res)=>{
  res.json({data:{profiles:await availableDemoProfiles()}});
}));

authRouter.post('/demo',loginLimiter,ah(async(req,res)=>{
  if (!demoLoginEnabled()) return res.status(404).json({error:'Demo access is not enabled'});
  const profile = Object.hasOwn(DEMO_PROFILES, req.body.profile) ? DEMO_PROFILES[req.body.profile] : null;
  if (!profile) return res.status(400).json({error:'Choose the Admin or Employee demo'});
  const result=await tx(async(c)=>{
    const {rows:[user]}=await c.query('SELECT * FROM users WHERE email=$1 FOR UPDATE',[profile.email]);
    if (!user?.is_active || !user.is_demo || user.role!==profile.role || user.must_change_password || (profile.role==='employee'&&!user.employee_id)) return null;
    await c.query('UPDATE users SET last_login_at=now() WHERE id=$1',[user.id]);
    return {user:safeUser(user),...await newSession(c,user,req.headers['user-agent'])};
  });
  if (!result) return res.status(503).json({error:'This demo profile is unavailable. Please try again later.'});
  setRefreshTokenCookie(res,result.raw);
  res.json({user:result.user,accessToken:result.accessToken});
}));

authRouter.post('/login',loginLimiter,ah(async(req,res)=>{
  const parsed=loginSchema.safeParse(req.body);
  if(!parsed.success) return res.status(400).json({error:parsed.error.issues[0].message});
  const {email,password}=parsed.data;
  const result=await tx(async(c)=>{
    const {rows:[user]}=await c.query('SELECT * FROM users WHERE lower(email)=lower($1) FOR UPDATE',[email]);
    const valid=await bcrypt.compare(password,user?.password_hash||DUMMY_HASH);
    if(!user) return {status:401,error:'Invalid email or password'};
    if(user.locked_until && new Date(user.locked_until)>new Date()) return {status:423,error:'Account locked. Try again in 15 minutes.'};
    if(!valid) {
      await c.query(`UPDATE users SET failed_attempts=CASE WHEN locked_until<=now() THEN 1 ELSE failed_attempts+1 END,
        locked_until=CASE WHEN (CASE WHEN locked_until<=now() THEN 1 ELSE failed_attempts+1 END)>=5
          THEN now()+interval '15 minutes' ELSE NULL END WHERE id=$1`,[user.id]);
      return {status:401,error:'Invalid email or password'};
    }
    if(!user.is_active) return {status:403,error:'This account has been deactivated.'};
    await c.query('UPDATE users SET failed_attempts=0,locked_until=NULL,last_login_at=now() WHERE id=$1',[user.id]);
    return {user:safeUser(user),...await newSession(c,user,req.headers['user-agent'])};
  });
  if(result.error) return res.status(result.status).json({error:result.error});
  setRefreshTokenCookie(res,result.raw);
  res.json({user:result.user,accessToken:result.accessToken});
}));

authRouter.post('/refresh',ah(async(req,res)=>{
  const raw=req.cookies?.[REFRESH_COOKIE_NAME];
  if(typeof raw!=='string'||raw.length!==64) return res.status(401).json({error:'Refresh token required'});
  const result=await tx(async(c)=>{
    const hash=hashToken(raw);
    const {rows:[owner]}=await c.query('SELECT user_id FROM refresh_tokens WHERE token_hash=$1',[hash]);
    if(!owner) return {error:'Invalid refresh token'};
    // Lock the user before tokens consistently across session mutations.
    const {rows:[user]}=await c.query('SELECT * FROM users WHERE id=$1 FOR UPDATE',[owner.user_id]);
    const {rows:[token]}=await c.query('SELECT * FROM refresh_tokens WHERE token_hash=$1 FOR UPDATE',[hash]);
    if(token.revoked_at) {
      await c.query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[owner.user_id]);
      return {error:'Session expired. Please log in again.'};
    }
    if(!user?.is_active || new Date(token.expires_at)<=new Date()) return {error:'Session expired. Please log in again.'};
    await c.query('UPDATE refresh_tokens SET revoked_at=now() WHERE id=$1',[token.id]);
    return newSession(c,user,req.headers['user-agent']);
  });
  if(result.error) { clearRefreshTokenCookie(res); return res.status(401).json({error:result.error}); }
  setRefreshTokenCookie(res,result.raw);
  res.json({accessToken:result.accessToken});
}));

authRouter.post('/logout',ah(async(req,res)=>{
  const raw=req.cookies?.[REFRESH_COOKIE_NAME];
  if(typeof raw==='string') await query('UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL',[hashToken(raw)]);
  clearRefreshTokenCookie(res); res.status(204).end();
}));
authRouter.get('/me',ah(async(req,res)=>{
  if(!req.user) return res.status(401).json({error:'Authentication required'});
  res.json({data:{user:req.user,permissions:permissionsForUser(req.user),demo:isReadOnlyDemo(req.user)}});
}));
authRouter.post('/change-password',ah(async(req,res)=>{
  if(!req.user) return res.status(401).json({error:'Authentication required'});
  const parsed=changePasswordSchema.safeParse(req.body);
  if(!parsed.success) return res.status(400).json({error:parsed.error.issues[0].message});
  const result=await tx(async(c)=>{
    const {rows:[user]}=await c.query('SELECT * FROM users WHERE id=$1 FOR UPDATE',[req.user.id]);
    if(!await bcrypt.compare(parsed.data.currentPassword,user.password_hash)) return {error:'Current password incorrect'};
    await c.query('UPDATE users SET password_hash=$1,must_change_password=FALSE WHERE id=$2',[await bcrypt.hash(parsed.data.newPassword,10),user.id]);
    const current=req.cookies?.[REFRESH_COOKIE_NAME];
    await c.query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL AND ($2::text IS NULL OR token_hash<>$2)',[user.id,current?hashToken(current):null]);
    return {};
  });
  if(result.error) return res.status(400).json(result);
  res.status(204).end();
}));
export default authRouter;
