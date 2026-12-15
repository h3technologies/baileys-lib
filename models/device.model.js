import mongoose from 'mongoose'


const deviceSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,

    },
    phone: {
        type: String,
        required: true
    },
    status: {
        type: String,
        default: 'Connected',

    },
    apikey: {
        type: String,
        required: true,
    },
    connected_At: {
        type: Date,
        default: null
    },
    disconnected_At: {
        type: Date,
        default: null
    }
})







const Device = mongoose.model('Device', deviceSchema);

export default Device;
