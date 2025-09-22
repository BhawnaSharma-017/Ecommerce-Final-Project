const nodemailer = require("nodemailer");

function generateOTP() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: "muskan.17044@gmail.com",       
    pass: "eveh wnps iuaw xpmc",   
  },
});

module.exports = {
  generateOTP,
  transporter,
};
