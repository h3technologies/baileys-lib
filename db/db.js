import mongoose from "mongoose";



const connectDb = async () => {

    await mongoose.connect(process.env.DB_URI).then(() => {

        console.log('DB connect successfully');
    }).catch((err) => {

        console.log('DB Connection Error: ', err);

    })
}


export default connectDb;







