const authorizedUser = (req, res, next) => {
  const apikey = req.query.apikey;
  console.log(apikey == 'h3techs.com');


  if (!apikey || apikey != 'h3techs.com') {
    return res.status(403).json({ success: false, message: "You are not authorized to access this route key required" });
  }

  next();

}
export default authorizedUser;
