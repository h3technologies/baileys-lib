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

messageSchema.index({ to: 1, msg: 1 });
messageSchema.index({ createdAt: 1 });

const Message = mongoose.model('Message', messageSchema);

export default Message;