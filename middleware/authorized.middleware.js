// Protects admin routes. The key comes from ADMIN_API_KEY in the env file.
const authorizedUser = (req, res, next) => {
  const expected = process.env.ADMIN_API_KEY;
  const apikey = req.query.apikey;

  if (!expected || !apikey || apikey !== expected) {
    return res.status(403).json({ success: false, message: "You are not authorized to access this route key required" });
  }

  next();
}
export default authorizedUser;
