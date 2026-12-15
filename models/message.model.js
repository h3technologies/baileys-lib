import mongoose from 'mongoose'


const messageSchema = new mongoose.Schema({
    from: {
        type: String,
        required: true,
    },
    msg: {
        type: String,
        required: true,
    },
    to: {
        type: String,
        required: true,
    },

    device_Id: {
        type: String,
        required: true,
    },
}, { timestamps: true })







const Message = mongoose.model('Message', messageSchema);

export default Message;